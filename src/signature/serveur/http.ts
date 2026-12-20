import 'server-only'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { and, eq, isNull } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { erreur, reponseTropDEssais } from '@/branchements/http'
import { db } from '@/branchements/base'
import { elements, fichiers } from '@/schema'
import { JETON_FORMAT, MESSAGE_ARRET } from '@/signature/regles/signature'
import { champsDuSignataire, nomSignataire } from '@/signature/regles/signataires'
import type { RegleLimite } from '@/branchements/limite-debit'
import { ipRequete } from '@/branchements/http'
import { env } from '@/branchements/env'
import { cheminFichier, dossierStockage } from '@/branchements/stockage'
import { hostKind } from '@/branchements/http'
import { enregistrerEchec, lireBlocage, verifierLimite } from '@/branchements/limite-debit'
import { prendreVerrouSync } from '@/branchements/moteur-crm'
import { CODE_ESSAIS_MAX, CODE_VALIDITE_MIN } from '@/signature/contrat'
import type { ChampSignature } from '@/signature/contrat-complet'
import { lireParJetonSignataire, mettreEnFileEmail, type Contexte, type Enveloppe as LigneEnveloppe, type LectureJetonSignataire, type LigneSignataire } from '@/signature/serveur'
import { numeroDe } from '@/branchements/divers'
import { MARQUE } from '@/marque'

/**
 * Outils communs aux routes /api/signature/* (hôte espace, sans session : le lien est le secret) et pont entre
 * les routes et le moteur (./index.ts). Le lien est PERSONNEL à un signataire (table `signataires`) ; une enveloppe
 * à signataire unique (lien de l'enveloppe, aucune ligne) garde un signataire virtuel.
 */

export const SANS_CACHE = { 'Cache-Control': 'no-store' }

/** 5 envois de code par heure et par signataire. */
export const LIMITE_CODE: RegleLimite = { max: 5, fenetreSec: 60 * 60, blocageSec: 60 * 60 }
/** Codes faux : CODE_ESSAIS_MAX pendant la validité du code, puis blocage 15 min (garde-fou en plus du compte du moteur). */
export const LIMITE_VERIFICATION: RegleLimite = { max: CODE_ESSAIS_MAX, fenetreSec: CODE_VALIDITE_MIN * 60, blocageSec: 15 * 60 }
/** Garde-fou par adresse IP sur toutes les routes de signature. */
export const LIMITE_IP: RegleLimite = { max: 120, fenetreSec: 15 * 60, blocageSec: 15 * 60 }
/** Vérification publique d'un PDF : 20 dépôts par 15 min et par IP. */
export const LIMITE_VERIFIER_PDF: RegleLimite = { max: 20, fenetreSec: 15 * 60, blocageSec: 15 * 60 }

export const jetonSchema = z.string().regex(JETON_FORMAT)

/** Enveloppe telle que lue pour la page et les routes : ligne de la table + titre, référence et pages du document. */
export type Enveloppe = Omit<LigneEnveloppe, 'champs'> & { champs: ChampSignature[]; titre: string; ref: string; pages: number | null }

/** Lien personnel lu : enveloppe enrichie, signataire du lien, tous les signataires, SES champs, lecture du moteur. */
export type LienSignataire = {
  e: Enveloppe
  s: LigneSignataire
  signataires: LigneSignataire[]
  /** Champs attribués à ce signataire (ceux sans attribution reviennent au premier). */
  champs: ChampSignature[]
  /** Autres signatures obligatoires encore attendues. */
  autresRestants: number
  lecture: LectureJetonSignataire
}

async function enrichir(e: LigneEnveloppe): Promise<Enveloppe> {
  const [doc] = await db()
    .select({ data: elements.data })
    .from(elements)
    .where(and(eq(elements.collection, 'docs'), eq(elements.id, e.documentId), isNull(elements.supprimeLe)))
    .limit(1)
  const d = (doc?.data && typeof doc.data === 'object' ? doc.data : {}) as Record<string, unknown>
  const [f] = await db().select({ pages: fichiers.pages }).from(fichiers).where(eq(fichiers.sha256, e.fichierOrigSha)).limit(1)
  return {
    ...e,
    champs: (Array.isArray(e.champs) ? e.champs : []) as ChampSignature[],
    titre: typeof d.title === 'string' && d.title ? d.title : 'Document',
    ref: numeroDe(d),
    pages: f?.pages ?? null,
  }
}

/**
 * Lien d'un signataire, quel que soit son statut (la page « déjà signé », le téléchargement du PDF signé et les pages
 * d'explication en ont besoin après la clôture) ; le jeton n'est jamais stocké, seule son empreinte l'est.
 * Ne journalise rien. null : jeton inconnu ou mal formé.
 */
export async function lireLienSignataire(jeton: string): Promise<LienSignataire | null> {
  if (!JETON_FORMAT.test(jeton)) return null
  const lecture = await lireParJetonSignataire(db(), jeton)
  const { enveloppe: brut, signataire: s } = lecture
  if (!brut || !s) return null
  const signataires = lecture.signataires ?? [s]
  const e = await enrichir(brut)
  const champs = lecture.ok ? lecture.champs : champsDuSignataire(e.champs, s.id, signataires[0]?.id === s.id)
  const autresRestants = signataires.filter((x) => x.id !== s.id && x.obligatoire && x.statut !== 'signe' && x.statut !== 'refuse').length
  return { e, s, signataires, champs, autresRestants, lecture }
}

/** Les routes de signature n'existent que sur l'hôte espace (404 ailleurs) ; Origin, s'il est présent, doit être l'espace. */
export function gardeEspace(req: Request): NextResponse | null {
  if (hostKind(req.headers.get('host')) !== 'espace') return new NextResponse(null, { status: 404 })
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origine = req.headers.get('origin')
    if (origine && origine !== new URL(env().ESPACE_URL).origin) return erreur(403, 'origine_refusee', 'Requête refusée : origine inattendue.')
  }
  return null
}

export type Corps<T> = { ok: true; data: T } | { ok: false; reponse: NextResponse }

/** Corps JSON validé par Zod, avec une taille maximale adaptée (les signatures tracées sont des images). */
export async function lireJson<S extends z.ZodType>(req: Request, schema: S, max = 64_000): Promise<Corps<z.infer<S>>> {
  let brut: unknown
  try {
    const texte = await req.text()
    if (texte.length > max) return { ok: false, reponse: erreur(413, 'trop_gros', 'Requête trop volumineuse.') }
    brut = texte ? JSON.parse(texte) : {}
  } catch {
    return { ok: false, reponse: erreur(400, 'json_invalide', 'Requête mal formée.') }
  }
  const r = schema.safeParse(brut, { error: () => 'Données invalides.' })
  if (!r.success) return { ok: false, reponse: erreur(400, 'entree_invalide', r.error.issues[0]?.message ?? 'Données invalides.') }
  return { ok: true, data: r.data }
}

/** Contexte de la requête du signataire, transmis au journal du moteur (jamais de secret). */
export function contexte(req: Request): Contexte {
  return { ip: ipRequete(req), userAgent: req.headers.get('user-agent') ?? undefined }
}

export async function limiterIp(req: Request, nom: string, regle: RegleLimite = LIMITE_IP): Promise<NextResponse | null> {
  const d = await verifierLimite(`${nom}:${ipRequete(req)}`, regle)
  return d.autorise ? null : reponseTropDEssais(d.reessayerDansSec)
}

export type Chargement = ({ ok: true; jeton: string } & LienSignataire) | { ok: false; reponse: NextResponse }

/**
 * Hôte, limite par IP, format du jeton, lien existant ; `active` (défaut) exige en plus que l'enveloppe soit encore
 * signable ET que ce signataire puisse agir : 410 (messages distincts : déjà signé par lui, refus par lui, processus
 * arrêté par un autre signataire, expiré, annulé) ou 409 quand ce n'est pas encore son tour (ordre séquentiel).
 */
export async function chargerEnveloppe(req: Request, params: Promise<{ jeton: string }>, options: { active?: boolean } = {}): Promise<Chargement> {
  const garde = gardeEspace(req)
  if (garde) return { ok: false, reponse: garde }
  const limite = await limiterIp(req, 'signature')
  if (limite) return { ok: false, reponse: limite }
  const brut = (await params).jeton
  const r = jetonSchema.safeParse(brut)
  if (!r.success) return { ok: false, reponse: erreur(404, 'lien_invalide', 'Ce lien de signature est invalide.') }
  const lien = await lireLienSignataire(r.data)
  if (!lien) return { ok: false, reponse: erreur(404, 'lien_invalide', 'Ce lien de signature est invalide.') }
  if (options.active !== false && !lien.lecture.ok) {
    if (lien.lecture.raison === 'pas_son_tour') return { ok: false, reponse: erreur(409, 'pas_son_tour', MESSAGE_PAS_SON_TOUR) }
    if (lien.lecture.raison === 'deja_signe') return { ok: false, reponse: erreur(410, 'deja_signe', MESSAGE_DEJA_SIGNE) }
    return { ok: false, reponse: erreur(410, 'lien_expire', messageInactif(lien.e, lien.s)) }
  }
  return { ok: true, jeton: r.data, ...lien }
}

export const MESSAGE_PAS_SON_TOUR = 'Ce document doit d’abord être signé par un autre signataire. Vous recevrez un e-mail quand ce sera votre tour.'
export const MESSAGE_DEJA_SIGNE = 'Votre signature est déjà enregistrée. Le document sera finalisé quand tous les signataires auront signé.'

/** Message d'un lien inactif, pour CE signataire : son propre refus se distingue du processus arrêté par un autre. */
export function messageInactif(e: Pick<Enveloppe, 'statut' | 'expireLe'>, s?: Pick<LigneSignataire, 'statut'>): string {
  if (e.statut === 'signee') return 'Ce document a déjà été signé.'
  if (e.statut === 'refusee') return s?.statut === 'refuse' ? 'Vous avez refusé de signer ce document.' : `${MESSAGE_ARRET} Un signataire a refusé de signer ce document.`
  if (e.statut === 'annulee') return `${MESSAGE_ARRET} Cette demande de signature a été annulée par l'expéditeur.`
  // ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple
  return `Ce lien de signature a expiré. Demandez un nouvel envoi à votre interlocuteur ${MARQUE.nom}.`
}

/** Code faux : compte un échec par signataire ; blocage dès CODE_ESSAIS_MAX. */
export const cleCode = (enveloppeId: string, s: Pick<LigneSignataire, 'id'>): string => `signature-code:${enveloppeId}${s.id ? `:${s.id}` : ''}`
export async function echecCode(enveloppeId: string, s: Pick<LigneSignataire, 'id'>) {
  return enregistrerEchec(cleCode(enveloppeId, s), LIMITE_VERIFICATION)
}
export async function blocageCode(enveloppeId: string, s: Pick<LigneSignataire, 'id'>): Promise<number> {
  return lireBlocage(cleCode(enveloppeId, s))
}

/** Cookie de la session de signature (jeton de session du moteur, après code validé), limité aux routes de ce lien. */
export const COOKIE_SESSION = 'signature_session'
export function cheminCookie(jeton: string): string {
  return `/api/signature/${jeton}/`
}
export function enTeteCookieSession(jeton: string, sessionJeton: string, expireLe: Date): string {
  const secure = env().ESPACE_URL.startsWith('https://') ? '; Secure' : ''
  return `${COOKIE_SESSION}=${sessionJeton}; Path=${cheminCookie(jeton)}; Expires=${expireLe.toUTCString()}; HttpOnly; SameSite=Strict${secure}`
}
export function lireCookieSession(req: Request): string | null {
  const brut = req.headers.get('cookie') ?? ''
  for (const part of brut.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE_SESSION) return v.join('=') || null
  }
  return null
}

/** Nom affiché du signataire du lien (« Prénom Nom », sinon le nom de l'enveloppe, sinon l'adresse). */
export const nomDuSignataire = (s: Pick<LigneSignataire, 'prenom' | 'nom' | 'societe' | 'email'>): string => nomSignataire(s) || s.email

/**
 * E-mail « Votre code de signature » au signataire du lien, mis en file (activité mailauto `a_envoyer`, envoyée par
 * votre service d'envoi d'e-mails). Le code en clair n'est jamais dans le journal de preuve, les tables du module ni la
 * réponse HTTP (seule son empreinte est stockée) ; dans l'e-mail en file, il figure jusqu'à l'envoi puis doit être
 * masqué par votre service (`masquerApresEnvoi`, voir BRANCHEMENTS.md, section 3).
 */
export async function envoyerCodeParEmail(e: Pick<Enveloppe, 'compteId' | 'titre' | 'ref'>, to: string, code: string): Promise<string> {
  return db().transaction(async (tx) => {
    await prendreVerrouSync(tx)
    return mettreEnFileEmail(tx, {
      cid: e.compteId,
      to,
      subject: 'Votre code de signature',
      body:
        `Bonjour,\n\nVoici votre code pour signer le document « ${e.titre}${e.ref ? ` (${e.ref})` : ''} » :\n\n${code}\n\n` +
        `Il est valable ${CODE_VALIDITE_MIN} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.\n\n` +
        // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
        `Signature électronique simple · ${MARQUE.nomSign}`,
      fichiers: [],
      modele: 'code',
      gabarit: { modele: 'code', document: { titre: e.titre, ...(e.ref ? { ref: e.ref } : {}) }, code, validite: `${CODE_VALIDITE_MIN} minutes` },
      masquerApresEnvoi: [code],
    })
  })
}

/** Sert un PDF du stockage (fichier de l'enveloppe) ; `disposition` inline (lecture) ou attachment (téléchargement). */
export async function servirPdf(sha256: string, nom: string, disposition: 'inline' | 'attachment'): Promise<Response> {
  const [f] = await db().select().from(fichiers).where(eq(fichiers.sha256, sha256)).limit(1)
  if (!f) return erreur(404, 'introuvable', 'Fichier introuvable.')
  const chemin = cheminFichier(dossierStockage(env().STORAGE_DIR), sha256, 'orig')
  let taille: number
  try {
    taille = (await stat(chemin)).size
  } catch {
    return erreur(404, 'introuvable', 'Fichier introuvable.')
  }
  const propre = nom.replace(/[^\w.() -]+/g, '_').replace(/\.pdf$/i, '') || 'document'
  const flux = Readable.toWeb(createReadStream(chemin)) as ReadableStream<Uint8Array>
  return new Response(flux, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(taille),
      'Content-Disposition': `${disposition}; filename="${propre}.pdf"; filename*=UTF-8''${encodeURIComponent(`${propre}.pdf`)}`,
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'",
      'X-Content-Type-Options': 'nosniff',
      ...SANS_CACHE,
    },
  })
}
