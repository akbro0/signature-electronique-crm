/**
 * Enveloppes de signature (tables enveloppes, codes_signature, sessions_signature) : création avec jeton de lien
 * (32 octets aléatoires, seul son sha256 est conservé), lecture par jeton, codes à 6 chiffres par e-mail (hachés,
 * CODE_VALIDITE_MIN, CODE_ESSAIS_MAX), sessions de signature (15 min), refus, annulation, expiration.
 * Chaque étape est journalisée dans le journal chaîné (./journal.ts).
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { codesSignature, enveloppes, sessionsSignature } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { CODE_ESSAIS_MAX, CODE_VALIDITE_MIN, LIEN_VALIDITE_JOURS, type ChampSignature, type StatutEnveloppe as StatutBase } from '@/signature/contrat'
import type { StatutEnveloppeComplet } from '@/signature/contrat-complet'
import { masquerEmail } from '@/signature/serveur/contexte'
import { journaliser, sha256Hex } from '@/signature/serveur/journal'
import type { Contexte, Executeur } from '@/signature/serveur/types'

export const SESSION_VALIDITE_MIN = 15
/** Statut d'une enveloppe : ceux du parcours à signataire unique et « partiellement_signee » (plusieurs signataires). */
export type StatutEnveloppe = StatutBase | StatutEnveloppeComplet
/** Statuts d'une enveloppe encore en cours (lien utilisable). */
export const STATUTS_ACTIFS: StatutEnveloppe[] = ['envoyee', 'ouverte', 'code_envoye', 'partiellement_signee']
export const NATURES_SIGNABLES = new Set(['devis', 'rapport', 'maintenance', 'document', 'annexe'])

export type Enveloppe = typeof enveloppes.$inferSelect

const JETON_RE = /^[A-Za-z0-9_-]{43}$/
export const hacherJeton = (jeton: string): string => sha256Hex(jeton)
export const nouveauJeton = (): string => randomBytes(32).toString('base64url')
export const JETON_FORMAT = JETON_RE

export class FichierAbsent extends Error {
  constructor(sha256: string) {
    super(`Fichier ${sha256.slice(0, 12)}… absent du stockage.`)
    this.name = 'FichierAbsent'
  }
}

export type EntreeEnveloppe = {
  documentId: string
  compteId: string
  signataire: { nom: string; email: string }
  champs: ChampSignature[]
  message: string
  /** Empreinte du PDF d'origine (déjà dans le stockage). */
  fichierOrigSha: string
}

export type EnveloppeCreee = { enveloppeId: string; jeton: string; expireLe: Date; hashOrig: string }

/**
 * Crée l'enveloppe : lit le PDF d'origine dans le stockage (hashOrig recalculé), jeton aléatoire (renvoyé EN CLAIR une
 * seule fois, pour l'e-mail), expiration LIEN_VALIDITE_JOURS, journal « envoi ».
 */
export async function creerEnveloppe(ex: Executeur, dossier: string, entree: EntreeEnveloppe, maintenant = Date.now()): Promise<EnveloppeCreee> {
  let octets: Buffer
  try {
    octets = await readFile(cheminFichier(dossier, entree.fichierOrigSha))
  } catch {
    throw new FichierAbsent(entree.fichierOrigSha)
  }
  const hashOrig = createHash('sha256').update(octets).digest('hex')
  if (hashOrig !== entree.fichierOrigSha) throw new Error('Le fichier stocké ne correspond pas à son empreinte.')
  const jeton = nouveauJeton()
  const enveloppeId = uuidv7()
  const expireLe = new Date(maintenant + LIEN_VALIDITE_JOURS * 86_400_000)
  await ex.insert(enveloppes).values({
    id: enveloppeId,
    documentId: entree.documentId,
    compteId: entree.compteId,
    fournisseur: 'interne',
    statut: 'envoyee',
    message: entree.message,
    signataireNom: entree.signataire.nom,
    signataireEmail: entree.signataire.email,
    jetonHash: hacherJeton(jeton),
    expireLe,
    champs: entree.champs,
    fichierOrigSha: entree.fichierOrigSha,
    hashOrig,
    creeLe: new Date(maintenant),
  })
  await journaliser(ex, enveloppeId, { type: 'envoi', details: { destinataire: entree.signataire.email, document: entree.documentId, champs: entree.champs.length, hashOrig } }, maintenant)
  return { enveloppeId, jeton, expireLe, hashOrig }
}

export async function lireEnveloppe(ex: Executeur, enveloppeId: string): Promise<Enveloppe | null> {
  const [e] = await ex.select().from(enveloppes).where(eq(enveloppes.id, enveloppeId)).limit(1)
  return e ?? null
}

export type LectureJeton = { ok: true; enveloppe: Enveloppe } | { ok: false; raison: 'introuvable' | 'expiree' | 'terminee'; statut?: StatutEnveloppe }

/** Enveloppe d'un jeton : forme du jeton, empreinte, expiration et statut vérifiés. Ne journalise rien. */
export async function lireParJeton(ex: Executeur, jeton: string, maintenant = Date.now()): Promise<LectureJeton> {
  if (typeof jeton !== 'string' || !JETON_RE.test(jeton)) return { ok: false, raison: 'introuvable' }
  const [e] = await ex.select().from(enveloppes).where(eq(enveloppes.jetonHash, hacherJeton(jeton))).limit(1)
  if (!e) return { ok: false, raison: 'introuvable' }
  const statut = e.statut as StatutEnveloppe
  if (statut === 'expiree' || (STATUTS_ACTIFS.includes(statut) && e.expireLe.getTime() <= maintenant)) return { ok: false, raison: 'expiree', statut }
  if (!STATUTS_ACTIFS.includes(statut)) return { ok: false, raison: 'terminee', statut }
  return { ok: true, enveloppe: e }
}

async function changerStatut(ex: Executeur, enveloppeId: string, de: StatutEnveloppe[], vers: StatutEnveloppe, champs: Partial<Enveloppe> = {}): Promise<boolean> {
  const r = await ex
    .update(enveloppes)
    .set({ statut: vers, ...champs })
    .where(and(eq(enveloppes.id, enveloppeId), inArray(enveloppes.statut, de)))
    .returning({ id: enveloppes.id })
  return r.length > 0
}

/**
 * Relance (rappel depuis le CRM) : nouveau jeton de lien (l'ancien lien devient invalide, seule son empreinte était
 * conservée), journal « envoi » avec relance: true. Renvoie le jeton EN CLAIR une seule fois ; null si l'enveloppe n'est plus active.
 */
export async function renouvelerJeton(ex: Executeur, enveloppeId: string, maintenant = Date.now()): Promise<{ jeton: string; expireLe: Date } | null> {
  const e = await lireEnveloppe(ex, enveloppeId)
  if (!e || !STATUTS_ACTIFS.includes(e.statut as StatutEnveloppe) || e.expireLe.getTime() <= maintenant) return null
  const jeton = nouveauJeton()
  const r = await ex
    .update(enveloppes)
    .set({ jetonHash: hacherJeton(jeton) })
    .where(and(eq(enveloppes.id, enveloppeId), inArray(enveloppes.statut, STATUTS_ACTIFS)))
    .returning({ id: enveloppes.id })
  if (!r.length) return null
  await journaliser(ex, enveloppeId, { type: 'envoi', details: { relance: true, destinataire: e.signataireEmail, document: e.documentId } }, maintenant)
  return { jeton, expireLe: e.expireLe }
}

/** Première ouverture du lien : statut « ouverte », ouvertLe, journal « ouverture » (une seule fois). */
export async function marquerOuverte(ex: Executeur, enveloppeId: string, contexte: Contexte, maintenant = Date.now()): Promise<void> {
  if (await changerStatut(ex, enveloppeId, ['envoyee'], 'ouverte', { ouvertLe: new Date(maintenant) })) {
    await journaliser(ex, enveloppeId, { type: 'ouverture', contexte }, maintenant)
  }
}

/** Toutes les pages ont été affichées : lectureCompleteLe, journal « lecture_complete » (une seule fois). */
export async function marquerLectureComplete(ex: Executeur, enveloppeId: string, contexte: Contexte, maintenant = Date.now()): Promise<void> {
  const r = await ex
    .update(enveloppes)
    .set({ lectureCompleteLe: new Date(maintenant) })
    .where(and(eq(enveloppes.id, enveloppeId), isNull(enveloppes.lectureCompleteLe), inArray(enveloppes.statut, STATUTS_ACTIFS)))
    .returning({ id: enveloppes.id })
  if (r.length) await journaliser(ex, enveloppeId, { type: 'lecture_complete', contexte }, maintenant)
}

const hacherCode = (sel: string, code: string): string => sha256Hex(`${sel}:${code}`)

/**
 * Nouveau code à 6 chiffres (les codes précédents non validés sont supprimés) ; haché sha256 + sel.
 * Renvoie le code EN CLAIR une seule fois (pour l'e-mail). Statut → « code_envoye », journal « code_envoye ».
 */
export async function creerCode(ex: Executeur, enveloppeId: string, contexte: Contexte, maintenant = Date.now()): Promise<{ code: string; expireLe: Date }> {
  const e = await lireEnveloppe(ex, enveloppeId)
  if (!e || !STATUTS_ACTIFS.includes(e.statut as StatutEnveloppe)) throw new Error('Enveloppe absente ou terminée.')
  return creerCodePour(ex, e, { email: e.signataireEmail }, contexte, maintenant)
}

/**
 * Clé des codes et sessions : l'enveloppe seule (un signataire) ou « enveloppeId:signataireId » (plusieurs signataires :
 * un code et une session PAR signataire, dans les mêmes tables codes_signature / sessions_signature).
 */
export const cleSignataire = (enveloppeId: string, signataireId?: string): string => (signataireId ? `${enveloppeId}:${signataireId}` : enveloppeId)

/** Code pour un destinataire (clé : voir cleSignataire) ; `signataireId` est journalisé, jamais le code. */
export async function creerCodePour(ex: Executeur, e: Enveloppe, destinataire: { email: string; signataireId?: string }, contexte: Contexte, maintenant = Date.now()): Promise<{ code: string; expireLe: Date }> {
  const cle = cleSignataire(e.id, destinataire.signataireId)
  await ex.delete(codesSignature).where(and(eq(codesSignature.enveloppeId, cle), isNull(codesSignature.valideLe)))
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const sel = randomBytes(16).toString('hex')
  const expireLe = new Date(maintenant + CODE_VALIDITE_MIN * 60_000)
  await ex.insert(codesSignature).values({ id: uuidv7(), enveloppeId: cle, hash: `${sel}:${hacherCode(sel, code)}`, expireLe, creeLe: new Date(maintenant) })
  await changerStatut(ex, e.id, ['envoyee', 'ouverte'], 'code_envoye')
  const signataire = destinataire.signataireId ? { signataireId: destinataire.signataireId } : {}
  await journaliser(ex, e.id, { type: 'code_envoye', contexte, details: { canal: 'Email', destinataire: masquerEmail(destinataire.email), validiteMin: CODE_VALIDITE_MIN, ...signataire } }, maintenant)
  return { code, expireLe }
}

export type ResultatCode =
  | { ok: true; sessionJeton: string; expireLe: Date; essais: number }
  | { ok: false; raison: 'absent' | 'expire' | 'bloque' | 'incorrect'; essaisRestants: number }

/**
 * Vérifie un code : chaque essai est compté AVANT la comparaison (le 6e essai est refusé même s'il est juste),
 * un code validé ne sert qu'une fois. Succès → session de signature (15 min) dont le jeton est renvoyé en clair.
 */
export async function verifierCode(ex: Executeur, enveloppeId: string, code: string, contexte: Contexte, maintenant = Date.now()): Promise<ResultatCode> {
  return verifierCodePour(ex, enveloppeId, undefined, code, contexte, maintenant)
}

/** Vérification pour un signataire (clé : voir cleSignataire) ; la session créée porte la même clé. */
export async function verifierCodePour(ex: Executeur, enveloppeId: string, signataireId: string | undefined, code: string, contexte: Contexte, maintenant = Date.now()): Promise<ResultatCode> {
  const cle = cleSignataire(enveloppeId, signataireId)
  const signataire = signataireId ? { signataireId } : {}
  return ex.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'code:' + cle}))`)
    const [c] = await tx
      .select()
      .from(codesSignature)
      .where(and(eq(codesSignature.enveloppeId, cle), isNull(codesSignature.valideLe)))
      .orderBy(sql`${codesSignature.creeLe} desc`)
      .limit(1)
    const refus = async (raison: 'absent' | 'expire' | 'bloque' | 'incorrect', essais: number): Promise<ResultatCode> => {
      await journaliser(tx, enveloppeId, { type: 'code_refuse', contexte, details: { motif: raison, essai: essais, essaisMax: CODE_ESSAIS_MAX, ...signataire } }, maintenant)
      return { ok: false, raison, essaisRestants: Math.max(0, CODE_ESSAIS_MAX - essais) }
    }
    if (!c) return refus('absent', 0)
    if (c.essais >= CODE_ESSAIS_MAX) return refus('bloque', c.essais)
    const [maj] = await tx
      .update(codesSignature)
      .set({ essais: sql`${codesSignature.essais} + 1` })
      .where(eq(codesSignature.id, c.id))
      .returning({ essais: codesSignature.essais })
    const essais = maj?.essais ?? c.essais + 1
    if (c.expireLe.getTime() <= maintenant) return refus('expire', essais)
    const [sel, attendu] = c.hash.split(':')
    const saisi = String(code ?? '').replace(/\s+/g, '')
    const ok = /^\d{6}$/.test(saisi) && !!sel && !!attendu && timingSafeEqual(Buffer.from(hacherCode(sel, saisi), 'hex'), Buffer.from(attendu, 'hex'))
    if (!ok) return refus('incorrect', essais)
    await tx.update(codesSignature).set({ valideLe: new Date(maintenant) }).where(eq(codesSignature.id, c.id))
    await journaliser(tx, enveloppeId, { type: 'code_valide', contexte, details: { canal: 'Email', chiffres: 6, essais, ...signataire } }, maintenant)
    const session = await creerSession(tx, cle, maintenant)
    return { ok: true, ...session, essais }
  })
}

/** Session de signature courte (15 min) ; seul le sha256 du jeton est conservé. `cle` : voir cleSignataire. */
export async function creerSession(ex: Executeur, cle: string, maintenant = Date.now()): Promise<{ sessionJeton: string; expireLe: Date }> {
  const sessionJeton = nouveauJeton()
  const expireLe = new Date(maintenant + SESSION_VALIDITE_MIN * 60_000)
  await ex.insert(sessionsSignature).values({ id: hacherJeton(sessionJeton), enveloppeId: cle, expireLe, creeLe: new Date(maintenant) })
  return { sessionJeton, expireLe }
}

/** Session valide pour l'enveloppe (signataire unique) ou, avec `signataireId`, pour ce signataire. */
export async function verifierSession(ex: Executeur, enveloppeId: string, sessionJeton: string, maintenant = Date.now(), signataireId?: string): Promise<boolean> {
  if (typeof sessionJeton !== 'string' || !JETON_RE.test(sessionJeton)) return false
  const [s] = await ex
    .select()
    .from(sessionsSignature)
    .where(and(eq(sessionsSignature.id, hacherJeton(sessionJeton)), eq(sessionsSignature.enveloppeId, cleSignataire(enveloppeId, signataireId))))
    .limit(1)
  return !!s && s.expireLe.getTime() > maintenant
}

/** Le signataire refuse de signer : statut « refusee », journal « refus ». */
export async function refuser(ex: Executeur, enveloppeId: string, contexte: Contexte, motif = '', maintenant = Date.now()): Promise<boolean> {
  const ok = await changerStatut(ex, enveloppeId, STATUTS_ACTIFS, 'refusee')
  if (ok) await journaliser(ex, enveloppeId, { type: 'refus', contexte, details: motif ? { motif: motif.slice(0, 500) } : undefined }, maintenant)
  return ok
}

/** Annulation côté CRM : statut « annulee », journal « annulation », sessions supprimées. */
export async function annuler(ex: Executeur, enveloppeId: string, motif = 'annulation par l’émetteur', maintenant = Date.now()): Promise<boolean> {
  const ok = await changerStatut(ex, enveloppeId, STATUTS_ACTIFS, 'annulee')
  if (ok) {
    await ex.delete(sessionsSignature).where(sql`${sessionsSignature.enveloppeId} = ${enveloppeId} or ${sessionsSignature.enveloppeId} like ${enveloppeId + ':%'}`)
    await journaliser(ex, enveloppeId, { type: 'annulation', details: { motif } }, maintenant)
  }
  return ok
}

/**
 * Enveloppes actives dont le lien a expiré → « expiree » (journal « annulation », motif expiration). Renvoie-les.
 * `retenir` (tests sur base partagée) : documents pris en compte.
 */
export async function expirer(ex: Executeur, maintenant = Date.now(), retenir?: (documentId: string) => boolean): Promise<Enveloppe[]> {
  const liste = await ex
    .select()
    .from(enveloppes)
    .where(and(inArray(enveloppes.statut, STATUTS_ACTIFS), lt(enveloppes.expireLe, new Date(maintenant))))
  const faites: Enveloppe[] = []
  for (const e of liste) {
    if (retenir && !retenir(e.documentId)) continue
    if (await changerStatut(ex, e.id, STATUTS_ACTIFS, 'expiree')) {
      await journaliser(ex, e.id, { type: 'annulation', details: { motif: 'expiration', validiteJours: LIEN_VALIDITE_JOURS } }, maintenant)
      faites.push({ ...e, statut: 'expiree' })
    }
  }
  return faites
}

/** Enveloppes actives d'un document (normalement une au plus). */
export async function enveloppesActives(ex: Executeur, documentId: string): Promise<Enveloppe[]> {
  return ex.select().from(enveloppes).where(and(eq(enveloppes.documentId, documentId), inArray(enveloppes.statut, STATUTS_ACTIFS)))
}

/** Nettoyage : sessions et codes expirés depuis plus d'un jour. */
export async function purgerSecretsExpires(ex: Executeur, maintenant = Date.now()): Promise<void> {
  const limite = new Date(maintenant - 86_400_000)
  await ex.delete(sessionsSignature).where(lt(sessionsSignature.expireLe, limite))
  await ex.delete(codesSignature).where(lt(codesSignature.expireLe, limite))
}
