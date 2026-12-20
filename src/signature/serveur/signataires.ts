/**
 * Enveloppes à PLUSIEURS signataires : table `signataires` (un lien personnel et un code par
 * signataire), lecture par jeton personnel, champs par signataire, signature d'un signataire (dessin + champs,
 * statut « signe »), finalisation (scellement réutilisé : ./scellement.ts) quand tous les signataires obligatoires
 * ont signé, sinon enveloppe « partiellement_signee » et doc.sig.signataires[] mis à jour ; ordre séquentiel
 * (le suivant reçoit son e-mail après la signature du précédent) ; relance par signataire.
 *
 * Compatibilité avec le parcours à signataire unique : une enveloppe sans ligne `signataires` (un seul signataire, colonnes signataireNom /
 * signataireEmail) continue de fonctionner : `lireParJetonSignataire` fabrique un signataire « virtuel » (id vide),
 * codes, sessions et signature passent alors par les fonctions du parcours à signataire unique (./enveloppes.ts).
 *
 * API pour la page client (QR, refus) et la partie cryptographique (journal, certificat personnel) : voir ./index.ts.
 */
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { enveloppes, sessionsSignature, signataires as tableSignataires } from '@/schema'
import { Imprimante } from '@/branchements/impression'
import { appliquerDansTransaction, prendreVerrouSync, type BaseSync, type TxSync } from '@/branchements/moteur-crm'
import { MARQUE } from '@/marque'
import { champObligatoire, champsDuSignataire, estSonTour, nomSignataire, signatairesANotifier, toutObligatoireSigne, type SignataireSaisi } from '@/signature/regles/signataires'
import type { ChampSignature as ChampBase, DossierPreuve } from '@/signature/contrat'
import type { ChampSignature as ChampComplet, MotifRefus, Origine, Refus, Signataire } from '@/signature/contrat-complet'
import { SUJETS_PROGRESSION } from '@/signature/emails-contrat'
import { lireAutorite, type Autorite } from '@/signature/serveur/ca'
import { signerDocumentSignataire } from '@/signature/serveur/certificat-signataire'
import { chargerCles, dossierCles } from '@/signature/serveur/cles'
import { heureParis, jourParis } from '@/signature/serveur/contexte'
import { idActivite, lireElement, lireFichier, lireSection, mettreEnFileEmail, reecrireDansTransaction, stockerFichier } from '@/branchements/documents-crm'
import {
  cleSignataire,
  creerCode,
  creerCodePour,
  creerEnveloppe,
  FichierAbsent,
  hacherJeton,
  JETON_FORMAT,
  lireEnveloppe,
  marquerLectureComplete,
  marquerOuverte,
  nouveauJeton,
  STATUTS_ACTIFS,
  verifierCodePour,
  verifierSession,
  type Enveloppe,
  type EntreeEnveloppe,
  type EnveloppeCreee,
  type ResultatCode,
  type StatutEnveloppe,
} from '@/signature/serveur/enveloppes'
import { journaliser } from '@/signature/serveur/journal'
import { incrusterChamps } from '@/signature/serveur/pdf'
import { typesChamps } from '@/signature/serveur/preuve'
import { scellerEnveloppe, signer, type Cosignataire, type DemandeSignature, type OptionsScellement } from '@/signature/serveur/scellement'
import type { Contexte, Executeur, Imprimeur } from '@/signature/serveur/types'
import { numeroDe } from '@/branchements/divers'


export type LigneSignataire = typeof tableSignataires.$inferSelect

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const estImage = (v: string): boolean => v.startsWith('data:image/')

/** Signataire « virtuel » d'une enveloppe à signataire unique (aucune ligne `signataires`) : id vide. */
export function signataireVirtuel(env: Enveloppe): LigneSignataire {
  const statut = env.statut === 'signee' ? 'signe' : env.statut === 'refusee' ? 'refuse' : env.ouvertLe ? 'ouvert' : 'en_attente'
  return {
    id: '',
    enveloppeId: env.id,
    type: 'particulier',
    prenom: '',
    nom: env.signataireNom,
    societe: null,
    fonction: null,
    role: null,
    email: env.signataireEmail,
    telephone: null,
    qualite: null,
    ordre: null,
    obligatoire: true,
    statut,
    jetonHash: env.jetonHash,
    expireLe: env.expireLe,
    ouvertLe: env.ouvertLe,
    lectureCompleteLe: env.lectureCompleteLe,
    signeLe: env.signeLe,
    refuseLe: null,
    motifRefus: null,
    commentaireRefus: null,
    imageSignatureSha: null,
    certificatPem: null,
    certificatEmpreinte: null,
    hashSignature: null,
    creeLe: env.creeLe,
  }
}
export const estVirtuel = (s: Pick<LigneSignataire, 'id'>): boolean => s.id === ''

/** Forme du contrat (doc.sig.signataires[], dossier de preuve) depuis une ligne de la table. */
export function versSignataire(l: LigneSignataire): Signataire & { signeLe?: string } {
  return {
    id: l.id,
    type: l.type as Signataire['type'],
    prenom: l.prenom,
    nom: l.nom,
    ...(l.societe ? { societe: l.societe } : {}),
    ...(l.fonction ? { fonction: l.fonction } : {}),
    ...(l.role ? { role: l.role } : {}),
    email: l.email,
    ...(l.telephone ? { telephone: l.telephone } : {}),
    ...(l.qualite ? { qualite: l.qualite } : {}),
    ...(typeof l.ordre === 'number' ? { ordre: l.ordre } : {}),
    obligatoire: l.obligatoire,
    statut: l.statut as Signataire['statut'],
    ...(l.signeLe ? { signeLe: jourParis(l.signeLe.getTime()) } : {}),
  }
}

export const cosignataire = (l: LigneSignataire): Cosignataire => ({ id: l.id, nom: nomSignataire(l) || l.email, email: l.email, tel: l.telephone ?? undefined, qualite: l.qualite ?? undefined })

/** Signataires d'une enveloppe, dans l'ordre (ordre puis création). */
export async function lireSignataires(ex: Executeur, enveloppeId: string): Promise<LigneSignataire[]> {
  return ex
    .select()
    .from(tableSignataires)
    .where(eq(tableSignataires.enveloppeId, enveloppeId))
    .orderBy(sql`${tableSignataires.ordre} nulls last`, asc(tableSignataires.creeLe), asc(tableSignataires.id))
}

/** Champ tel que le CRM l'envoie (sig.fields[]) : signataireId et obligatoire facultatifs (enveloppe à signataire unique), type « qualite » admis. */
export type ChampSaisi = Omit<ChampComplet, 'signataireId' | 'obligatoire'> & Partial<Pick<ChampComplet, 'signataireId' | 'obligatoire'>>
export type EntreeEnveloppeMulti = Omit<EntreeEnveloppe, 'signataire' | 'champs'> & { signataires: SignataireSaisi[]; champs: ChampSaisi[] }
export type SignataireCree = { signataire: LigneSignataire; /** Jeton EN CLAIR (à envoyer par e-mail), null tant que ce n'est pas son tour. */ jeton: string | null }
export type EnveloppeMultiCreee = EnveloppeCreee & { signataires: SignataireCree[] }

/**
 * Crée l'enveloppe (creerEnveloppe : le premier signataire est recopié dans signataireNom / signataireEmail et
 * son lien est celui de l'enveloppe) et une ligne par signataire. Les identifiants saisis par le CRM (uid) sont
 * remplacés par des UUID v7 ; les champs suivent (signataireId), un champ sans signataire va au premier.
 * Renvoie, pour chaque signataire à prévenir maintenant (ordre séquentiel respecté), son jeton en clair.
 */
export async function creerEnveloppeMulti(ex: Executeur, dossier: string, entree: EntreeEnveloppeMulti, maintenant = Date.now()): Promise<EnveloppeMultiCreee> {
  if (!entree.signataires.length) throw new Error('Aucun signataire.')
  const ids = new Map<string, string>()
  const saisis = entree.signataires.map((s) => {
    const id = UUID_RE.test(s.id) ? s.id : uuidv7()
    ids.set(s.id, id)
    return { ...s, id }
  })
  const premier = saisis[0]!
  const champs: ChampComplet[] = entree.champs.map((c) => ({
    ...c,
    type: c.type,
    signataireId: (c.signataireId && ids.get(c.signataireId)) || (c.signataireId && saisis.some((s) => s.id === c.signataireId) ? c.signataireId : premier.id),
    obligatoire: champObligatoire(c),
  }))
  const cree = await creerEnveloppe(ex, dossier, { ...entree, signataire: { nom: nomSignataire(premier) || premier.email, email: premier.email }, champs: champs as unknown as ChampBase[] }, maintenant)
  const aNotifier = new Set(signatairesANotifier(saisis.map((s) => ({ ...s, statut: 'en_attente' as const }))).map((s) => s.id))
  const resultats: SignataireCree[] = []
  for (const [i, s] of saisis.entries()) {
    const jeton = i === 0 ? cree.jeton : nouveauJeton()
    const ligne: typeof tableSignataires.$inferInsert = {
      id: s.id,
      enveloppeId: cree.enveloppeId,
      type: s.type,
      prenom: s.prenom,
      nom: s.nom,
      societe: s.societe || null,
      fonction: s.fonction || null,
      role: s.role || null,
      email: s.email,
      telephone: s.telephone || null,
      qualite: s.qualite || null,
      ordre: typeof s.ordre === 'number' ? s.ordre : null,
      obligatoire: s.obligatoire !== false,
      statut: 'en_attente',
      jetonHash: hacherJeton(jeton),
      expireLe: cree.expireLe,
      creeLe: new Date(maintenant + i),
    }
    await ex.insert(tableSignataires).values(ligne)
    const [inseree] = await ex.select().from(tableSignataires).where(eq(tableSignataires.id, s.id))
    resultats.push({ signataire: inseree!, jeton: aNotifier.has(s.id) ? jeton : null })
  }
  return { ...cree, signataires: resultats }
}

export type LectureJetonSignataire =
  | { ok: true; enveloppe: Enveloppe; signataire: LigneSignataire; signataires: LigneSignataire[]; champs: ChampComplet[] }
  | { ok: false; raison: 'introuvable' | 'expiree' | 'terminee' | 'deja_signe' | 'refuse' | 'pas_son_tour'; statut?: StatutEnveloppe; enveloppe?: Enveloppe; signataire?: LigneSignataire; signataires?: LigneSignataire[] }

/**
 * Enveloppe et signataire d'un lien personnel : forme du jeton, empreinte, expiration, statut de l'enveloppe, statut du
 * signataire (déjà signé, refusé), tour de signature (ordre séquentiel). `champs` : uniquement les siens.
 * Enveloppe à signataire unique (lien de l'enveloppe, aucune ligne signataire) : signataire virtuel. Ne journalise rien.
 */
export async function lireParJetonSignataire(ex: Executeur, jeton: string, maintenant = Date.now()): Promise<LectureJetonSignataire> {
  if (typeof jeton !== 'string' || !JETON_FORMAT.test(jeton)) return { ok: false, raison: 'introuvable' }
  const hash = hacherJeton(jeton)
  const [ligne] = await ex.select().from(tableSignataires).where(eq(tableSignataires.jetonHash, hash)).limit(1)
  let enveloppe: Enveloppe | null
  let signataires: LigneSignataire[]
  let signataire: LigneSignataire
  if (ligne) {
    enveloppe = await lireEnveloppe(ex, ligne.enveloppeId)
    if (!enveloppe) return { ok: false, raison: 'introuvable' }
    signataires = await lireSignataires(ex, enveloppe.id)
    signataire = signataires.find((s) => s.id === ligne.id) ?? ligne
  } else {
    const [e] = await ex.select().from(enveloppes).where(eq(enveloppes.jetonHash, hash)).limit(1)
    if (!e) return { ok: false, raison: 'introuvable' }
    enveloppe = e
    // Lien de l'enveloppe (signataire unique) : signataire virtuel ; des lignes `signataires` ajoutées à côté (sans reprendre ce
    // lien) sont des cosignataires.
    signataire = signataireVirtuel(e)
    signataires = [signataire, ...(await lireSignataires(ex, e.id))]
  }
  const statut = enveloppe.statut as StatutEnveloppe
  const echec = (raison: Exclude<LectureJetonSignataire, { ok: true }>['raison']): LectureJetonSignataire => ({ ok: false, raison, statut, enveloppe: enveloppe!, signataire, signataires })
  if (statut === 'expiree' || (STATUTS_ACTIFS.includes(statut) && enveloppe.expireLe.getTime() <= maintenant)) return echec('expiree')
  if (!STATUTS_ACTIFS.includes(statut)) return echec('terminee')
  if (signataire.statut === 'signe') return echec('deja_signe')
  if (signataire.statut === 'refuse') return echec('refuse')
  if (!estSonTour(signataire, signataires)) return echec('pas_son_tour')
  const champs = champsDuSignataire((enveloppe.champs ?? []) as ChampComplet[], signataire.id, signataires[0]?.id === signataire.id)
  return { ok: true, enveloppe, signataire, signataires, champs }
}

/** Première ouverture du lien personnel : signataire « ouvert », enveloppe « ouverte » (si « envoyee »), journal « ouverture » (une fois). */
export async function ouvrirSignataire(ex: Executeur, env: Enveloppe, s: LigneSignataire, contexte: Contexte, maintenant = Date.now()): Promise<void> {
  if (estVirtuel(s)) return marquerOuverte(ex, env.id, contexte, maintenant)
  const r = await ex
    .update(tableSignataires)
    .set({ statut: 'ouvert', ouvertLe: new Date(maintenant) })
    .where(and(eq(tableSignataires.id, s.id), eq(tableSignataires.statut, 'en_attente')))
    .returning({ id: tableSignataires.id })
  if (!r.length) return
  await ex
    .update(enveloppes)
    .set({ statut: 'ouverte', ouvertLe: new Date(maintenant) })
    .where(and(eq(enveloppes.id, env.id), eq(enveloppes.statut, 'envoyee')))
  await journaliser(ex, env.id, { type: 'ouverture', contexte, details: { signataireId: s.id, signataire: nomSignataire(s) } }, maintenant)
}

/** Toutes les pages affichées par ce signataire : lectureCompleteLe (signataire et enveloppe), journal « lecture_complete » (une fois par signataire). */
export async function lectureCompleteSignataire(ex: Executeur, env: Enveloppe, s: LigneSignataire, contexte: Contexte, maintenant = Date.now()): Promise<void> {
  if (estVirtuel(s)) return marquerLectureComplete(ex, env.id, contexte, maintenant)
  const r = await ex
    .update(tableSignataires)
    .set({ lectureCompleteLe: new Date(maintenant) })
    .where(and(eq(tableSignataires.id, s.id), sql`${tableSignataires.lectureCompleteLe} is null`))
    .returning({ id: tableSignataires.id })
  if (!r.length) return
  await ex
    .update(enveloppes)
    .set({ lectureCompleteLe: new Date(maintenant) })
    .where(and(eq(enveloppes.id, env.id), sql`${enveloppes.lectureCompleteLe} is null`))
  await journaliser(ex, env.id, { type: 'lecture_complete', contexte, details: { signataireId: s.id } }, maintenant)
}

/** Code à 6 chiffres du signataire (renvoyé EN CLAIR une seule fois, pour l'e-mail) ; un code par signataire. */
export function creerCodeSignataire(ex: Executeur, env: Enveloppe, s: LigneSignataire, contexte: Contexte, maintenant = Date.now()): Promise<{ code: string; expireLe: Date }> {
  return estVirtuel(s) ? creerCode(ex, env.id, contexte, maintenant) : creerCodePour(ex, env, { email: s.email, signataireId: s.id }, contexte, maintenant)
}

/** Vérifie le code du signataire ; la session renvoyée ne vaut que pour lui. */
export function verifierCodeSignataire(ex: Executeur, env: Enveloppe, s: LigneSignataire, code: string, contexte: Contexte, maintenant = Date.now()): Promise<ResultatCode> {
  return verifierCodePour(ex, env.id, s.id || undefined, code, contexte, maintenant)
}

export function verifierSessionSignataire(ex: Executeur, enveloppeId: string, signataireId: string, sessionJeton: string, maintenant = Date.now()): Promise<boolean> {
  return verifierSession(ex, enveloppeId, sessionJeton, maintenant, signataireId || undefined)
}

/**
 * Nouveau lien personnel (l'ancien devient invalide ; seule son empreinte était conservée). Si le signataire est le
 * premier, le lien de l'enveloppe suit (compatibilité). Journal « envoi » (relance ou suivant). null si l'enveloppe
 * n'est plus active ou si le signataire a déjà signé / refusé. Renvoie le jeton EN CLAIR une seule fois.
 */
export async function renouvelerJetonSignataire(ex: Executeur, env: Enveloppe, s: LigneSignataire, motif: 'relance' | 'suivant' | 'progression', maintenant = Date.now()): Promise<{ jeton: string; expireLe: Date } | null> {
  if (!STATUTS_ACTIFS.includes(env.statut as StatutEnveloppe) || env.expireLe.getTime() <= maintenant) return null
  if (estVirtuel(s) || s.statut === 'signe' || s.statut === 'refuse') return null
  const jeton = nouveauJeton()
  const r = await ex
    .update(tableSignataires)
    .set({ jetonHash: hacherJeton(jeton) })
    .where(and(eq(tableSignataires.id, s.id), inArray(tableSignataires.statut, ['en_attente', 'ouvert'])))
    .returning({ id: tableSignataires.id })
  if (!r.length) return null
  const tous = await lireSignataires(ex, env.id)
  if (tous[0]?.id === s.id) await ex.update(enveloppes).set({ jetonHash: hacherJeton(jeton) }).where(eq(enveloppes.id, env.id))
  await journaliser(ex, env.id, { type: 'envoi', details: { ...(motif === 'relance' ? { relance: true } : motif === 'progression' ? { progression: true } : { suivant: true }), destinataire: s.email, document: env.documentId, signataireId: s.id } }, maintenant)
  return { jeton, expireLe: env.expireLe }
}

export const lienSignature = (espaceUrl: string, jeton: string): string => `${espaceUrl.replace(/\/+$/, '')}/signer/${jeton}`

/**
 * E-mail « document à signer » (ou « Rappel ») au signataire, mis en file (activité mailauto envoyée par le worker) ;
 * le jeton n'apparaît que dans l'e-mail (masqué dans l'activité après l'envoi). Le verrou de synchronisation doit être pris.
 */
export async function envoyerLienSignature(
  tx: TxSync,
  env: Pick<Enveloppe, 'compteId' | 'documentId' | 'message'>,
  s: Pick<LigneSignataire, 'nom' | 'prenom' | 'email'>,
  jeton: string,
  expireLe: Date,
  espaceUrl: string,
  options: { relance?: boolean; /** Ordre séquentiel : invitation enrichie de « <Nom> a déjà signé ». */ progression?: Progression } = {},
  maintenant = Date.now(),
): Promise<string> {
  const doc = await lireElement(tx, 'docs', env.documentId)
  const entreprise = await lireSection(tx, 'entreprise')
  // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
  const nomEntreprise = texte(entreprise.nom) || texte(entreprise.raison) || MARQUE.nom
  const titre = texte(doc?.data.title) || 'Document'
  const ref = numeroDe(doc?.data)
  const lien = lienSignature(espaceUrl, jeton)
  const nom = nomSignataire(s) || s.email
  const validite = expireLe.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })
  const pied = `Ce lien est personnel et valable jusqu’au ${validite}. Un code de vérification vous sera envoyé à cette adresse au moment de signer.\n\nSignature électronique simple · ${MARQUE.nomSign}\n${nomEntreprise}` // ✏️ MARQUE.nomSign (src/marque.ts)
  const p = options.progression
  const dejaSigne = p?.vientDeSigner ? `${p.vientDeSigner} a déjà signé ce document.\n\n` : ''
  const message = texte(env.message)
  const modele = options.relance ? 'relance' : 'a_signer'
  return mettreEnFileEmail(
    tx,
    {
      cid: env.compteId,
      to: s.email,
      subject: options.relance ? `Rappel : votre document${ref ? ` ${ref}` : ''} à signer en ligne` : `Votre document${ref ? ` ${ref}` : ''} à signer en ligne`,
      body: options.relance
        ? `Bonjour ${nom},\n\n${dejaSigne}Vous n'avez pas encore signé le document ci-dessous. Voici un nouveau lien pour le consulter et le signer en ligne (le précédent n'est plus valable).\n\n• ${titre}${ref ? ` (${ref})` : ''}\n\nConsulter et signer en ligne : ${lien}\n\n${pied}`
        : `Bonjour ${nom},\n\n${dejaSigne}${message || 'Vous trouverez ci-dessous un document à lire et à signer en ligne.'}\n\n• ${titre}${ref ? ` (${ref})` : ''}\n\nConsulter et signer en ligne : ${lien}\n\n${pied}`,
      fichiers: [],
      modele,
      gabarit: {
        modele,
        destinataire: nom,
        document: { titre, ...(ref ? { ref } : {}) },
        bouton: { libelle: 'Consulter et signer', url: lien },
        ...(message && !options.relance ? { message } : {}),
        validite: `jusqu’au ${validite}`,
        ...(p ? { progression: p } : {}),
      },
      masquerApresEnvoi: [jeton],
    },
    maintenant,
  )
}

/** Progression d'une enveloppe à plusieurs signataires (gabarit des e-mails). */
export type Progression = { signes: string[]; restants: string[]; vientDeSigner?: string }

/** Qui a signé, qui reste (signataires en cours : ni signé ni refusé). */
export function progressionEnveloppe(tous: Pick<LigneSignataire, 'prenom' | 'nom' | 'societe' | 'email' | 'statut'>[], vientDeSigner?: string): Progression {
  const nom = (x: Pick<LigneSignataire, 'prenom' | 'nom' | 'societe' | 'email'>) => nomSignataire(x) || x.email
  return {
    signes: tous.filter((x) => x.statut === 'signe').map(nom),
    restants: tous.filter((x) => x.statut !== 'signe' && x.statut !== 'refuse').map(nom),
    ...(vientDeSigner ? { vientDeSigner } : {}),
  }
}

const ligneProgression = (p: Progression): string => `Signé par : ${p.signes.join(', ') || '—'}\nEn attente : ${p.restants.join(', ') || '—'}`

/**
 * E-mails de progression (plusieurs signataires, d'autres doivent encore signer). Le verrou de synchronisation doit être pris.
 * - « progression_signe » au signataire qui vient de signer (aucun lien) ;
 * - « progression_attente » à un signataire dont c'est le tour et qui avait déjà reçu son lien (nouveau lien personnel,
 *   masqué dans l'activité après l'envoi).
 */
export async function envoyerProgression(
  tx: TxSync,
  env: Pick<Enveloppe, 'compteId' | 'documentId'>,
  dest: Pick<LigneSignataire, 'nom' | 'prenom' | 'email'>,
  modele: 'progression_signe' | 'progression_attente',
  progression: Progression,
  lien: { jeton: string; expireLe: Date; espaceUrl: string } | null,
  maintenant = Date.now(),
): Promise<string> {
  const doc = await lireElement(tx, 'docs', env.documentId)
  const entreprise = await lireSection(tx, 'entreprise')
  // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
  const nomEntreprise = texte(entreprise.nom) || texte(entreprise.raison) || MARQUE.nom
  const titre = texte(doc?.data.title) || 'Document'
  const ref = numeroDe(doc?.data)
  const nom = nomSignataire(dest) || dest.email
  const docTexte = `• ${titre}${ref ? ` (${ref})` : ''}`
  const url = lien ? lienSignature(lien.espaceUrl, lien.jeton) : ''
  const validite = lien ? lien.expireLe.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : ''
  const pied = `Signature électronique simple · ${MARQUE.nomSign}\n${nomEntreprise}` // ✏️ MARQUE.nomSign (src/marque.ts)
  const body =
    modele === 'progression_signe'
      ? `Bonjour ${nom},\n\nSignature reçue. Vous recevrez le document signé dès que tous les signataires auront signé.\n\n${docTexte}\n\n${ligneProgression(progression)}\n\n${pied}`
      : `Bonjour ${nom},\n\n${progression.vientDeSigner ?? 'Un signataire'} a signé le document. Nous attendons maintenant votre signature.\n\n${docTexte}\n\n${ligneProgression(progression)}\n\n` +
        (lien
          ? `Consulter et signer en ligne : ${url}\n\nCe lien est personnel et valable jusqu’au ${validite} (le précédent n'est plus valable). Un code de vérification vous sera envoyé à cette adresse au moment de signer.\n\n${pied}`
          : `Poursuivez la signature sur la page déjà ouverte (votre lien reste valable).\n\n${pied}`)
  return mettreEnFileEmail(
    tx,
    {
      cid: env.compteId,
      to: dest.email,
      subject: SUJETS_PROGRESSION[modele](titre),
      body,
      fichiers: [],
      modele,
      gabarit: {
        modele,
        destinataire: nom,
        document: { titre, ...(ref ? { ref } : {}) },
        progression,
        ...(lien && modele === 'progression_attente' ? { bouton: { libelle: 'Consulter et signer', url }, validite: `jusqu’au ${validite}` } : {}),
      },
      ...(lien ? { masquerApresEnvoi: [lien.jeton] } : {}),
    },
    maintenant,
  )
}

export type FusionSignataire = { ok: true; champs: ChampComplet[] } | { ok: false; manquants: string[]; message: string }

/**
 * Fusionne les valeurs saisies par UN signataire dans les champs de l'enveloppe : seuls ses champs changent ; un champ
 * obligatoire vide (signature sans dessin, case non cochée, texte vide) est manquant ; « nom », « date » et « qualite »
 * vides reçoivent ses valeurs. Règle pure.
 */
export function fusionnerChampsSignataire(modele: ChampComplet[], saisis: Pick<ChampBase, 'id' | 'valeur'>[], s: Pick<LigneSignataire, 'id' | 'prenom' | 'nom' | 'email' | 'qualite'>, principal: boolean, dateTexte: string): FusionSignataire {
  const valeurs = new Map(saisis.map((c) => [c.id, texte(c.valeur)]))
  const siens = new Set(champsDuSignataire(modele, s.id, principal).map((c) => c.id))
  const manquants: string[] = []
  const champs: ChampComplet[] = modele.map((m) => {
    if (!siens.has(m.id)) return m
    const obligatoire = champObligatoire(m)
    let v = valeurs.get(m.id) ?? ''
    switch (m.type) {
      case 'signature':
      case 'paraphe':
        if (v && !estImage(v)) v = ''
        if (!v && (obligatoire || m.type === 'signature')) manquants.push(m.id)
        return { ...m, valeur: v.slice(0, 2_000_000) }
      case 'case':
        v = v === 'oui' ? 'oui' : ''
        if (obligatoire && !v) manquants.push(m.id)
        return { ...m, valeur: v }
      case 'date':
        return { ...m, valeur: (v || dateTexte).slice(0, 500) }
      case 'nom':
        return { ...m, valeur: (v || nomSignataire(s) || s.email).slice(0, 500) }
      case 'qualite':
        return { ...m, valeur: (v || s.qualite || '').slice(0, 500) }
      default:
        if (obligatoire && !v) manquants.push(m.id)
        return { ...m, valeur: v.slice(0, 500) }
    }
  })
  if (manquants.length) return { ok: false, manquants, message: 'Complétez tous vos champs obligatoires (la signature dessinée est requise).' }
  return { ok: true, champs }
}

export type DemandeSignatureSignataire = DemandeSignature & {
  /** Vide pour une enveloppe à signataire unique (signataire virtuel). */
  signataireId: string
  /** Appareil qui a dessiné la signature (page client) ; ordinateur par défaut. */
  origine?: Origine
}
export type OptionsSignatureSignataire = OptionsScellement & {
  /** Adresse publique de l'espace client (ESPACE_URL) : e-mail au signataire suivant (ordre séquentiel). */
  espaceUrl?: string
  /** Autorité de l'outil qui délivre le certificat personnel (sinon lue dans `dossierCles`, sinon SIGN_DIR). */
  autorite?: Autorite
  dossierCles?: string
}
export type ResultatSignatureSignataire =
  | { ok: true; enveloppeId: string; signataireId: string; finalise: true; preuve: DossierPreuve; fichierSigneSha: string; suivants: [] }
  | { ok: true; enveloppeId: string; signataireId: string; finalise: false; /** Signataires prévenus à la suite (ordre séquentiel). */ suivants: LigneSignataire[] }
  | { ok: false; raison: 'introuvable' | 'etat' | 'expiree' | 'session' | 'consentement' | 'champs' | 'pas_son_tour'; message: string; manquants?: string[] }

const refus = (raison: Exclude<ResultatSignatureSignataire, { ok: true }>['raison'], message: string, manquants?: string[]): ResultatSignatureSignataire => ({ ok: false, raison, message, ...(manquants ? { manquants } : {}) })

/**
 * Signature d'UN signataire : vérifications (enveloppe active, son tour, session personnelle, consentement, ses champs
 * obligatoires), dessin enregistré (fichier), champs fusionnés dans l'enveloppe, statut « signe », journal. Puis :
 * tous les signataires obligatoires ont signé → finalisation (scellement, document « signé », e-mails) ; sinon
 * enveloppe « partiellement_signee », doc.sig.signataires[] mis à jour, e-mail au(x) signataire(s) suivant(s).
 * Signataire virtuel (enveloppe à signataire unique) : parcours `signer` inchangé.
 */
export async function signerSignataire(base: BaseSync, dossier: string, demande: DemandeSignatureSignataire, options: OptionsSignatureSignataire = {}): Promise<ResultatSignatureSignataire> {
  if (!demande.signataireId) {
    const r = await signer(base, dossier, demande, options)
    return r.ok ? { ok: true, enveloppeId: r.enveloppeId, signataireId: '', finalise: true, preuve: r.preuve, fichierSigneSha: r.fichierSigneSha, suivants: [] } : r
  }
  const maintenant = options.maintenant ?? Date.now
  const imprimeurFourni = options.imprimeur
  let imprimeur: Imprimeur | null = imprimeurFourni ?? null
  try {
    return await base.transaction(async (tx) => {
      const [env] = await tx.select().from(enveloppes).where(eq(enveloppes.id, demande.enveloppeId)).for('update')
      if (!env) return refus('introuvable', 'Demande de signature introuvable.')
      const t0 = maintenant()
      const statut = env.statut as StatutEnveloppe
      if (statut === 'expiree' || (STATUTS_ACTIFS.includes(statut) && env.expireLe.getTime() <= t0)) return refus('expiree', 'Ce lien de signature a expiré.')
      if (!STATUTS_ACTIFS.includes(statut)) return refus('etat', statut === 'signee' ? 'Ce document est déjà signé.' : 'Cette demande de signature est terminée.')
      const avant = await lireSignataires(tx, env.id)
      const s = avant.find((x) => x.id === demande.signataireId)
      if (!s) return refus('introuvable', 'Signataire introuvable.')
      if (s.statut === 'signe') return refus('etat', 'Vous avez déjà signé ce document.')
      if (s.statut === 'refuse') return refus('etat', 'Vous avez refusé de signer ce document.')
      if (!estSonTour(s, avant)) return refus('pas_son_tour', 'Ce document doit d’abord être signé par un autre signataire.')
      if (!(await verifierSession(tx, env.id, demande.sessionJeton, t0, s.id))) return refus('session', 'Vérifiez d’abord le code reçu par e-mail (session expirée).')
      if (demande.consentement !== true) return refus('consentement', 'Le consentement explicite est requis pour signer.')
      const principal = avant[0]?.id === s.id
      const fusion = fusionnerChampsSignataire((env.champs ?? []) as ChampComplet[], demande.champs, s, principal, jourParis(t0).split('-').reverse().join('/'))
      if (!fusion.ok) return refus('champs', fusion.message, fusion.manquants)
      const champs = fusion.champs
      const siens = champsDuSignataire(champs, s.id, principal)
      const ctx = demande.contexte
      const detailsSignataire = { signataireId: s.id, signataire: nomSignataire(s) || s.email }

      // 1. Journal, dessin (fichier), empreinte du PDF après cette signature, ligne du signataire, champs de l'enveloppe.
      await journaliser(tx, env.id, { type: 'champs_remplis', contexte: ctx, details: { nombre: siens.length, types: typesChamps(siens as unknown as ChampBase[]), ...detailsSignataire } }, t0)
      await journaliser(tx, env.id, { type: 'consentement', contexte: ctx, details: detailsSignataire }, t0)
      const tSignature = maintenant()
      const dessin = siens.find((c) => c.type === 'signature' && c.valeur && estImage(c.valeur))?.valeur ?? ''
      let imageSignatureSha: string | null = null
      const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(dessin)
      if (m) imageSignatureSha = await stockerFichier(tx, dossier, Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64'), `signature-${s.id}.${m[1] === 'png' ? 'png' : 'jpg'}`, m[1] === 'png' ? 'image/png' : 'image/jpeg')
      const orig = await readOrig(dossier, env.fichierOrigSha)
      const apres = await incrusterChamps(orig, champs as unknown as ChampBase[], { nomSignataire: nomSignataire(s) || s.email, dateTexte: jourParis(tSignature).split('-').reverse().join('/') })
      // Certificat personnel à usage unique, PDF du signataire signé PAdES (fichier immuable), journal
      // « certificat_signataire » puis « signature_signataire », colonnes certificatPem / certificatEmpreinte / hashSignature.
      const cles = options.cles && 'clePrivee' in options.cles ? options.cles : await chargerCles(tx, options.cles)
      const dossierAutorite = options.dossierCles ?? ((options.cles && !('clePrivee' in options.cles) && options.cles.dossier) || dossierCles())
      const autorite = options.autorite ?? (await lireAutorite(dossierAutorite))
      const origine: Origine = demande.origine ?? 'ordinateur'
      const doc0 = await lireElement(tx, 'docs', env.documentId)
      const refDoc = numeroDe(doc0?.data) || texte(doc0?.data.title) || 'document'
      const signePerso = await signerDocumentSignataire(
        tx,
        dossier,
        { enveloppeId: env.id, signataireId: s.id, nom: nomSignataire(s) || s.email, email: s.email, pdf: apres, contexte: ctx, origine, nomFichier: `${refDoc}-signature-${nomSignataire(s).replace(/[^\p{L}\p{N}-]+/gu, '_') || s.id}.pdf` },
        { ...(autorite ? { autorite } : {}), motDePasse: cles.motDePasse, maintenant: tSignature },
      )
      const hashSignature = signePerso.hashSignature
      await journaliser(tx, env.id, { type: 'signature', contexte: ctx, signataireId: s.id, origine, details: { ...detailsSignataire, hashSignature, certificat: signePerso.certificat.empreinte, ...(imageSignatureSha ? { image: imageSignatureSha } : {}) } }, tSignature + 2)
      await tx.update(tableSignataires).set({ statut: 'signe', signeLe: new Date(tSignature), imageSignatureSha, hashSignature }).where(eq(tableSignataires.id, s.id))
      await tx.update(enveloppes).set({ champs }).where(eq(enveloppes.id, env.id))
      const tous = avant.map((x) => (x.id === s.id ? { ...x, statut: 'signe', signeLe: new Date(tSignature), imageSignatureSha, hashSignature } : x))
      const sigSignataires = tous.map(versSignataire)

      // 2. Tous les obligatoires ont signé → finalisation.
      if (toutObligatoireSigne(tous)) {
        await journaliser(tx, env.id, { type: 'finalisation', contexte: ctx, details: { signataires: tous.filter((x) => x.statut === 'signe').length } }, tSignature + 3)
        imprimeur ??= new Imprimante()
        const r = await scellerEnveloppe(tx, dossier, {
          env: { ...env, champs },
          champs: champs as unknown as ChampBase[],
          signataires: tous.filter((x) => x.statut === 'signe').map(cosignataire),
          contexte: ctx,
          tSignature,
          imprimeur,
          maintenant,
          cles,
          sigSupplement: { signataires: sigSignataires },
        })
        return { ok: true, enveloppeId: env.id, signataireId: s.id, finalise: true, ...r, suivants: [] }
      }

      // 3. Sinon : partiellement signée, progression sur le document, e-mail au(x) suivant(s).
      await tx.update(enveloppes).set({ statut: 'partiellement_signee' }).where(eq(enveloppes.id, env.id))
      await prendreVerrouSync(tx)
      const doc = await lireElement(tx, 'docs', env.documentId)
      const sig = (doc?.data.sig && typeof doc.data.sig === 'object' ? doc.data.sig : {}) as Record<string, unknown>
      if (doc) await reecrireDansTransaction(tx, 'docs', env.documentId, { sig: { ...sig, enveloppeId: env.id, viewedAt: texte(sig.viewedAt) || jourParis(env.ouvertLe?.getTime() ?? tSignature), signataires: sigSignataires } }, tSignature)
      const dejaPrevenus = new Set(signatairesANotifier(avant).map((x) => x.id))
      const suivants = signatairesANotifier(tous).filter((x) => !dejaPrevenus.has(x.id)) as LigneSignataire[]
      const espaceUrl = options.espaceUrl ?? process.env.ESPACE_URL ?? ''
      const envApres = { ...env, statut: 'partiellement_signee' as const }
      const progression = progressionEnveloppe(tous, detailsSignataire.signataire)
      // 3 a. Au signataire qui vient de signer : « Signature reçue » (aucun lien).
      await envoyerProgression(tx, env, s, 'progression_signe', progression, null, maintenant())
      // 3 b. Ordre séquentiel : le(s) suivant(s) reçoivent UNE invitation à signer, enrichie de « <Nom> a déjà signé ».
      const prevenus: LigneSignataire[] = []
      for (const suivant of suivants) {
        const r = await renouvelerJetonSignataire(tx, envApres, suivant, 'suivant', maintenant())
        if (!r) continue
        if (espaceUrl) await envoyerLienSignature(tx, env, suivant, r.jeton, r.expireLe, espaceUrl, { progression }, maintenant())
        prevenus.push(suivant)
      }
      // 3 c. Les autres signataires dont c'est le tour (déjà invités) : « Votre signature est attendue », nouveau lien
      // personnel (le jeton n'est jamais conservé en clair). Sans adresse de l'espace client : rien (lien actuel conservé).
      if (espaceUrl) {
        const nouveaux = new Set(suivants.map((x) => x.id))
        for (const autre of signatairesANotifier(tous).filter((x) => x.id !== s.id && !nouveaux.has(x.id)) as LigneSignataire[]) {
          // Signature en cours (session ouverte) : son lien reste valable, l'e-mail n'en porte pas de nouveau.
          const t = maintenant()
          const enCours = await tx
            .select({ id: sessionsSignature.id })
            .from(sessionsSignature)
            .where(and(eq(sessionsSignature.enveloppeId, cleSignataire(env.id, autre.id)), gt(sessionsSignature.expireLe, new Date(t))))
            .limit(1)
          const r = enCours.length ? null : await renouvelerJetonSignataire(tx, envApres, autre, 'progression', t)
          if (!r && !enCours.length) continue
          await envoyerProgression(tx, env, autre, 'progression_attente', progression, r ? { jeton: r.jeton, expireLe: r.expireLe, espaceUrl } : null, maintenant())
        }
      }
      return { ok: true, enveloppeId: env.id, signataireId: s.id, finalise: false, suivants: prevenus }
    })
  } finally {
    if (!imprimeurFourni && imprimeur) await imprimeur.fermer()
  }
}

async function readOrig(dossier: string, sha: string): Promise<Buffer> {
  const orig = await lireFichier(dossier, sha)
  if (!orig) throw new FichierAbsent(sha)
  return orig
}

/**
 * Refus motivé par un signataire : enveloppe « refusee » (les liens de TOUS les signataires
 * s'arrêtent), journal « refus » (motif, commentaire, signataire, appareil, IP), ligne du signataire « refuse »,
 * document du CRM marqué (status 'refusé', sig.refus, sig.signataires[]), activité « Signature refusée par … »,
 * e-mail d'information à l'entreprise (réglages « entreprise » du CRM) mis en file (modèle 'refus'). Tout dans UNE
 * transaction, horloge serveur. Renvoie false si l'enveloppe n'était plus active.
 */
export async function refuserSignataire(base: BaseSync, env: Enveloppe, s: LigneSignataire, contexte: Contexte, refus: { motif: string; commentaire?: string }, maintenant = Date.now()): Promise<boolean> {
  const motif = refus.motif.slice(0, 200)
  const commentaire = (refus.commentaire ?? '').trim().slice(0, 500)
  const nom = nomSignataire(s) || s.email
  return base.transaction(async (tx) => {
    const r = await tx
      .update(enveloppes)
      .set({ statut: 'refusee' })
      .where(and(eq(enveloppes.id, env.id), inArray(enveloppes.statut, STATUTS_ACTIFS)))
      .returning({ id: enveloppes.id })
    if (r.length !== 1) return false
    await journaliser(tx, env.id, { type: 'refus', contexte, ...(estVirtuel(s) ? {} : { signataireId: s.id }), details: { motif, ...(commentaire ? { commentaire } : {}), signataire: nom } }, maintenant)
    if (!estVirtuel(s)) await tx.update(tableSignataires).set({ statut: 'refuse', refuseLe: new Date(maintenant), motifRefus: motif, commentaireRefus: commentaire || null }).where(eq(tableSignataires.id, s.id))
    const tous = await lireSignataires(tx, env.id)

    // Document du CRM et activité, par le moteur de synchronisation (appareil « serveur », horloge serveur).
    await prendreVerrouSync(tx)
    const doc = await lireElement(tx, 'docs', env.documentId)
    const entreprise = await lireSection(tx, 'entreprise')
    const titre = texte(doc?.data.title) || 'Document'
    const ref = numeroDe(doc?.data)
    if (doc) {
      const sig = (doc.data.sig && typeof doc.data.sig === 'object' ? doc.data.sig : {}) as Record<string, unknown>
      const detail: Refus = { signataireId: s.id, motif: motif as MotifRefus, ...(commentaire ? { commentaire } : {}), le: new Date(maintenant).toISOString() }
      await reecrireDansTransaction(tx, 'docs', env.documentId, { status: 'refusé', sig: { ...sig, enveloppeId: env.id, refuse: true, refus: detail, ...(tous.length ? { signataires: tous.map(versSignataire) } : {}) } }, maintenant)
    }
    const idAct = idActivite()
    const activite = { id: idAct, cid: env.compteId, date: jourParis(maintenant), time: heureParis(maintenant).slice(0, 5), type: 'note', text: `Signature refusée par ${nom} : ${motif}${commentaire ? ` — ${commentaire}` : ''}` }
    const horloges = Object.fromEntries(Object.keys(activite).map((k) => [k, maintenant]))
    await appliquerDansTransaction(tx, { appareil: 'serveur', operations: [{ opId: uuidv7(), collection: 'activities', id: idAct, champs: activite, horloges, le: maintenant }] }, maintenant)

    // E-mail d'information à l'entreprise, mis en file : jamais d'envoi direct.
    const vers = texte(entreprise.email)
    if (vers) {
      await mettreEnFileEmail(
        tx,
        {
          cid: env.compteId,
          to: vers,
          subject: `Signature refusée — ${titre}${ref ? ` (${ref})` : ''}`,
          body:
            `Bonjour,\n\n${nom} a refusé de signer le document « ${titre}${ref ? ` (${ref})` : ''} ».\n\n` +
            `Motif : ${motif}\n${commentaire ? `Commentaire : ${commentaire}\n` : ''}\n` +
            `Le processus de signature est arrêté pour tous les signataires de ce document. Le document est marqué « refusé » dans le CRM.\n\n` +
            // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
            `Signature électronique simple · ${MARQUE.nomSign}`,
          fichiers: [],
          modele: 'refus',
          gabarit: { modele: 'refus', document: { titre, ...(ref ? { ref } : {}) }, refus: { signataire: nom, motif, ...(commentaire ? { commentaire } : {}) } },
        },
        maintenant,
      )
    }
    return true
  })
}
