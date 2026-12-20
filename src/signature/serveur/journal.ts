/**
 * Journal chaîné ET signé de la preuve (table evenements_preuve, AJOUT SEUL : UPDATE et DELETE refusés par la base,
 * migration 0006) : chaque entrée porte l'empreinte sha256 de la précédente (`precedent`), sa propre empreinte sha256
 * d'une sérialisation canonique (clés triées, sans `empreinte`), et la signature RSA-PSS de cette
 * empreinte par la clé « journal » de l'outil (journal-AAAA-NN), distincte de la clé de scellement.
 * Toute modification d'une entrée rompt la chaîne (vérifierChaine) ; une réécriture complète de la chaîne sans la clé
 * journal est détectée par les signatures ; une troncature est détectée par l'ancrage quotidien (ancrage.ts).
 *
 * Stockage (schéma figé, sans colonne dédiée) : la signature et l'identifiant de clé sont rangés dans `details._journal`
 * ({ signature, cleId }) et EXCLUS de l'empreinte ; `signataireId`, `origine` et `ua` (User-Agent) sont des clés de
 * `details` couvertes par l'empreinte, recopiées au premier niveau à la lecture (EvenementPreuveComplet).
 */
import { createHash } from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { clesSignature, evenementsPreuve } from '@/schema'
import type { EvenementPreuve } from '@/signature/contrat'
import type { EvenementPreuveComplet, Origine, TypeEvenementComplet } from '@/signature/contrat-complet'
import { chargerCleJournal, signerJournal, verifierSignatureJournal, type Cles } from '@/signature/serveur/cles'
import { analyserUserAgent } from '@/signature/serveur/contexte'
import type { Contexte, Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

export const EMPREINTE_ORIGINE = '0'.repeat(64)
const CLE_RESERVEE = '_journal'
const LONGUEUR_UA = 300

/** JSON canonique : clés triées à tous les niveaux, valeurs `undefined` omises. */
export function canonique(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map((x) => canonique(x === undefined ? null : x)).join(',')}]`
  const o = v as Record<string, unknown>
  const cles = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
  return `{${cles.map((k) => `${JSON.stringify(k)}:${canonique(o[k])}`).join(',')}}`
}

export const sha256Hex = (s: string | Buffer | Uint8Array): string => createHash('sha256').update(s).digest('hex')

export function empreinteEvenement(e: Omit<EvenementPreuve, 'empreinte'>): string {
  return sha256Hex(canonique(e))
}

type Signee = Partial<Pick<EvenementPreuveComplet, 'signatureJournal' | 'cleJournalId' | 'signataireId' | 'origine'>>
/** Entrée vérifiable : format affiché par le CRM (EvenementPreuve) ou complet (EvenementPreuveComplet). */
export type EntreeVerifiable = Omit<EvenementPreuve, 'type'> & { type: EvenementPreuve['type'] | TypeEvenementComplet } & Signee

/** Forme couverte par l'empreinte : sans `empreinte`, sans signature ni recopies de premier niveau. */
export function formeHachee(e: EntreeVerifiable): Omit<EvenementPreuve, 'empreinte'> {
  const copie: Record<string, unknown> = { ...e }
  for (const k of ['empreinte', 'signatureJournal', 'cleJournalId', 'signataireId', 'origine']) delete copie[k]
  return copie as unknown as Omit<EvenementPreuve, 'empreinte'>
}

export type ResultatChaine = { ok: boolean; rupture?: number }

/**
 * Vérifie une liste d'entrées (ordonnée par n) : numéros, chaînage et empreintes, et la signature de chaque entrée qui en
 * porte une (certificat de sa clé dans `certificats`, clé → PEM ; clé inconnue = rupture). `rupture` : n de la première
 * entrée fausse. Les entrées sans signature (journal antérieur à la clé journal) ne rompent pas la chaîne ici :
 * voir verifierChaineSignee pour l'exigence stricte.
 */
export function verifierChaineListe(journal: EntreeVerifiable[], certificats: ReadonlyMap<string, string> = new Map()): ResultatChaine {
  let precedent = EMPREINTE_ORIGINE
  for (let i = 0; i < journal.length; i++) {
    const e = journal[i]!
    if (e.n !== i + 1 || e.precedent !== precedent || empreinteEvenement(formeHachee(e)) !== e.empreinte) return { ok: false, rupture: e.n }
    if (e.signatureJournal) {
      const pem = e.cleJournalId ? certificats.get(e.cleJournalId) : undefined
      if (!pem || !verifierSignatureJournal(pem, e.empreinte, e.signatureJournal)) return { ok: false, rupture: e.n }
    }
    precedent = e.empreinte
  }
  return { ok: true }
}

type Ligne = typeof evenementsPreuve.$inferSelect

function versEvenement(l: Ligne): EvenementPreuveComplet {
  const details = l.details ? { ...l.details } : null
  const reserve = details && typeof details[CLE_RESERVEE] === 'object' && details[CLE_RESERVEE] ? (details[CLE_RESERVEE] as Record<string, unknown>) : null
  if (details) delete details[CLE_RESERVEE]
  const e: EvenementPreuveComplet = {
    n: l.n,
    type: l.type as TypeEvenementComplet,
    le: l.le.toISOString(),
    precedent: l.precedent,
    empreinte: l.empreinte,
    signatureJournal: typeof reserve?.signature === 'string' ? reserve.signature : '',
    cleJournalId: typeof reserve?.cleId === 'string' ? reserve.cleId : '',
  }
  if (l.ip) e.ip = l.ip
  if (l.appareil) e.appareil = l.appareil
  if (l.os) e.os = l.os
  if (l.navigateur) e.navigateur = l.navigateur
  if (details && Object.keys(details).length) {
    e.details = details
    if (typeof details.signataireId === 'string') e.signataireId = details.signataireId
    if (details.origine === 'ordinateur' || details.origine === 'telephone') e.origine = details.origine
  }
  return e
}

/** Journal complet d'une enveloppe (signatures et recopies incluses). */
export async function lireJournalComplet(ex: Executeur, enveloppeId: string): Promise<EvenementPreuveComplet[]> {
  const lignes = await ex.select().from(evenementsPreuve).where(eq(evenementsPreuve.enveloppeId, enveloppeId)).orderBy(asc(evenementsPreuve.n))
  return lignes.map(versEvenement)
}

/** Journal au format affiché par le CRM (DossierPreuve.journal) ; mêmes objets que lireJournalComplet. */
export async function lireJournal(ex: Executeur, enveloppeId: string): Promise<EvenementPreuve[]> {
  return (await lireJournalComplet(ex, enveloppeId)) as unknown as EvenementPreuve[]
}

/** Certificats (PEM) des clés journal citées par un journal, actives ou révoquées (toujours vérifiables). */
export async function certificatsJournal(ex: Executeur, journal: Pick<EvenementPreuveComplet, 'cleJournalId'>[]): Promise<Map<string, string>> {
  const ids = [...new Set(journal.map((e) => e.cleJournalId).filter(Boolean))]
  const certificats = new Map<string, string>()
  if (!ids.length) return certificats
  for (const c of await ex.select({ id: clesSignature.id, certificatPem: clesSignature.certificatPem }).from(clesSignature).where(inArray(clesSignature.id, ids))) certificats.set(c.id, c.certificatPem)
  return certificats
}

export async function verifierChaine(ex: Executeur, enveloppeId: string): Promise<ResultatChaine> {
  const journal = await lireJournalComplet(ex, enveloppeId)
  return verifierChaineListe(journal, await certificatsJournal(ex, journal))
}

export type ResultatChaineSignee = ResultatChaine & { entrees: number; signees: number; nonSignees: number; motifs: string[] }

/** Vérification stricte (dossier de preuve, intégrité hebdomadaire) : chaîne intacte ET chaque entrée signée par une clé journal connue. */
export async function verifierChaineSignee(ex: Executeur, enveloppeId: string): Promise<ResultatChaineSignee> {
  const journal = await lireJournalComplet(ex, enveloppeId)
  const certificats = await certificatsJournal(ex, journal)
  const chaine = verifierChaineListe(journal, certificats)
  const motifs: string[] = []
  if (!chaine.ok) motifs.push(`chaîne rompue à l’entrée ${chaine.rupture}`)
  const nonSignees = journal.filter((e) => !e.signatureJournal).map((e) => e.n)
  if (nonSignees.length) motifs.push(`entrée(s) sans signature de journal : ${nonSignees.join(', ')}`)
  return { ok: chaine.ok && !nonSignees.length, ...(chaine.rupture ? { rupture: chaine.rupture } : {}), entrees: journal.length, signees: journal.length - nonSignees.length, nonSignees: nonSignees.length, motifs }
}

export type Entree = {
  type: TypeEvenementComplet
  contexte?: Contexte
  details?: Record<string, unknown>
  signataireId?: string
  origine?: Origine
}

export type OptionsJournal = { cleJournal?: Cles }

let cleJournalImposee: Cles | null = null
let dernierAvertissement = 0

/** Impose la clé journal du processus (tests, scripts) ; null : retour à la clé active de la base (SIGN_DIR). */
export function imposerCleJournal(cles: Cles | null): void {
  cleJournalImposee = cles
}

async function cleJournalPourSigner(ex: Executeur, options: OptionsJournal): Promise<Cles | null> {
  if (options.cleJournal) return options.cleJournal
  if (cleJournalImposee) return cleJournalImposee
  try {
    return await chargerCleJournal(ex)
  } catch (e) {
    // Clé journal absente ou illisible : l'entrée reste chaînée mais NON signée ; verifierChaineSignee et la
    // vérification d'intégrité hebdomadaire le signalent. Avertissement au plus une fois par minute.
    const t = Date.now()
    if (t - dernierAvertissement > 60_000) {
      dernierAvertissement = t
      console.warn(`[${MARQUE.nomSign}] journal non signé : ${e instanceof Error ? e.message : String(e)}`)
    }
    return null
  }
}

/**
 * Ajoute une entrée au journal d'une enveloppe (verrou par enveloppe : numéros consécutifs, chaîne continue), signée par
 * la clé journal. `maintenant` : horloge du serveur (ms). Renvoie l'entrée telle qu'enregistrée.
 */
export async function journaliser(ex: Executeur, enveloppeId: string, entree: Entree, maintenant = Date.now(), options: OptionsJournal = {}): Promise<EvenementPreuveComplet> {
  return ex.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'preuve:' + enveloppeId}))`)
    const cle = await cleJournalPourSigner(tx, options)
    const [derniere] = await tx
      .select({ n: evenementsPreuve.n, empreinte: evenementsPreuve.empreinte, le: evenementsPreuve.le })
      .from(evenementsPreuve)
      .where(and(eq(evenementsPreuve.enveloppeId, enveloppeId)))
      .orderBy(sql`${evenementsPreuve.n} desc`)
      .limit(1)
    const n = (derniere?.n ?? 0) + 1
    // Jamais avant l'entrée précédente (horloge monotone par enveloppe).
    const le = new Date(Math.max(maintenant, (derniere?.le.getTime() ?? 0) + 1))
    const ua = entree.contexte?.userAgent ? analyserUserAgent(entree.contexte.userAgent) : null
    const sansEmpreinte: Omit<EvenementPreuve, 'empreinte'> = { n, type: entree.type as EvenementPreuve['type'], le: le.toISOString(), precedent: derniere?.empreinte ?? EMPREINTE_ORIGINE }
    if (entree.contexte?.ip) sansEmpreinte.ip = entree.contexte.ip
    if (ua) {
      sansEmpreinte.appareil = ua.appareil
      sansEmpreinte.os = ua.os
      sansEmpreinte.navigateur = ua.navigateur
    }
    const details: Record<string, unknown> = entree.details ? (JSON.parse(JSON.stringify(entree.details)) as Record<string, unknown>) : {}
    delete details[CLE_RESERVEE]
    if (entree.signataireId) details.signataireId = entree.signataireId
    if (entree.origine) details.origine = entree.origine
    if (entree.contexte?.userAgent) details.ua = entree.contexte.userAgent.slice(0, LONGUEUR_UA)
    if (Object.keys(details).length) sansEmpreinte.details = details
    const empreinte = empreinteEvenement(sansEmpreinte)
    const signatureJournal = cle ? signerJournal(cle, empreinte) : ''
    const cleJournalId = cle ? cle.keyId : ''
    const stockes = cle ? { ...(sansEmpreinte.details ?? {}), [CLE_RESERVEE]: { signature: signatureJournal, cleId: cleJournalId } } : sansEmpreinte.details
    await tx.insert(evenementsPreuve).values({
      enveloppeId,
      n,
      type: sansEmpreinte.type,
      le,
      ip: sansEmpreinte.ip ?? null,
      appareil: sansEmpreinte.appareil ?? null,
      os: sansEmpreinte.os ?? null,
      navigateur: sansEmpreinte.navigateur ?? null,
      details: stockes ?? null,
      precedent: sansEmpreinte.precedent,
      empreinte,
    })
    const e: EvenementPreuveComplet = { ...sansEmpreinte, type: entree.type, empreinte, signatureJournal, cleJournalId }
    if (entree.signataireId) e.signataireId = entree.signataireId
    if (entree.origine) e.origine = entree.origine
    return e
  })
}

/** Tête du journal toutes enveloppes : empreinte de la dernière entrée écrite et nombre total d'entrées. */
export async function teteJournal(ex: Executeur): Promise<{ tete: string; nombreEntrees: number; derniereLe: string | null }> {
  const [derniere] = await ex.select({ empreinte: evenementsPreuve.empreinte, le: evenementsPreuve.le }).from(evenementsPreuve).orderBy(sql`${evenementsPreuve.id} desc`).limit(1)
  const [compte] = await ex.select({ n: sql<number>`count(*)::int` }).from(evenementsPreuve)
  return { tete: derniere?.empreinte ?? EMPREINTE_ORIGINE, nombreEntrees: compte?.n ?? 0, derniereLe: derniere?.le.toISOString() ?? null }
}

/** Réglage de session lu par les déclencheurs de la migration 0006 : seule valeur qui autorise un DELETE (jamais un UPDATE). */
export const PURGE_PREUVE_AUTORISEE = 'conservation_echue'

/**
 * Autorise, dans la transaction courante seulement, la suppression de lignes des tables de preuve (evenements_preuve,
 * ancrages_journal, versions_documents) : fin de conservation légale (PREUVE_CONSERVATION_ANS), et nettoyage des tests.
 * Les UPDATE restent toujours refusés.
 */
export async function autoriserPurgePreuve(tx: Executeur): Promise<void> {
  await tx.execute(sql`select set_config('signature.purge_preuve', ${PURGE_PREUVE_AUTORISEE}, true)`)
}

/** Supprime le journal d'enveloppes (conservation échue ou tests) ; passe par autoriserPurgePreuve. */
export async function supprimerJournal(ex: Executeur, enveloppeIds: string[]): Promise<number> {
  if (!enveloppeIds.length) return 0
  return ex.transaction(async (tx) => {
    await autoriserPurgePreuve(tx)
    const l = await tx.delete(evenementsPreuve).where(inArray(evenementsPreuve.enveloppeId, enveloppeIds)).returning({ id: evenementsPreuve.id })
    return l.length
  })
}
