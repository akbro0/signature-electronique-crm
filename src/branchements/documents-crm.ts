/**
 * Pont entre le moteur de signature et les données du CRM (table elements) :
 * lecture d'un élément, réécriture d'un document par le moteur de synchronisation (horloge serveur), mise en file
 * d'un e-mail (activité `mailauto` avec mail.envoi = 'a_envoyer', envoyé ensuite par votre service d'e-mail),
 * stockage d'un fichier produit par le serveur (STORAGE_DIR/aa/bb/<sha256> + table fichiers).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { elements, fichiers } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { appliquerDansTransaction, prendreVerrouSync, type TxSync } from '@/branchements/moteur-crm'
import { heureParis, jourParis } from '@/signature/serveur/contexte'
import type { Executeur } from '@/signature/serveur/types'
import type { GabaritSignature } from '@/signature/emails-contrat'

export type Element = { id: string; data: Record<string, unknown>; horloges: Record<string, number> }

export async function lireElement(ex: Executeur, collection: string, id: string): Promise<Element | null> {
  const [l] = await ex
    .select({ id: elements.id, data: elements.data, horloges: elements.horloges })
    .from(elements)
    .where(and(eq(elements.collection, collection), eq(elements.id, id), isNull(elements.supprimeLe)))
    .limit(1)
  if (!l || !l.data || typeof l.data !== 'object' || Array.isArray(l.data)) return null
  return { id: l.id, data: l.data as Record<string, unknown>, horloges: l.horloges ?? {} }
}

/** Section des Paramètres (settings.<id>), ou {} si absente. */
export async function lireSection(ex: Executeur, id: string): Promise<Record<string, unknown>> {
  return (await lireElement(ex, 'settings', id))?.data ?? {}
}

/** Nom affiché d'un contact du CRM : « Prénom Nom », sinon l'entreprise. */
export function nomContact(c: Record<string, unknown> | null | undefined): string {
  if (!c) return ''
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  return [s(c.prenom), s(c.nom)].filter(Boolean).join(' ') || s(c.entreprise)
}

/**
 * Réécrit des champs de premier niveau d'un élément par le moteur de synchronisation (appareil « serveur »,
 * horloge serveur jamais inférieure à l'horloge existante du champ). Le verrou de synchronisation doit être pris
 * (prendreVerrouSync) : voir reecrireElement. Renvoie false si l'élément a disparu.
 */
export async function reecrireDansTransaction(tx: TxSync, collection: string, id: string, champs: Record<string, unknown>, maintenant: number): Promise<boolean> {
  const e = await lireElement(tx, collection, id)
  if (!e) return false
  const h = Math.max(maintenant, ...Object.keys(champs).map((k) => (e.horloges[k] ?? 0) + 1))
  const horloges = Object.fromEntries(Object.keys(champs).map((k) => [k, h]))
  await appliquerDansTransaction(tx, { appareil: 'serveur', operations: [{ opId: uuidv7(), collection, id, champs, horloges, le: h }] }, h)
  return true
}

export async function reecrireElement(ex: Executeur, collection: string, id: string, champs: Record<string, unknown>, maintenant = Date.now()): Promise<boolean> {
  return ex.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    return reecrireDansTransaction(tx, collection, id, champs, maintenant)
  })
}

/** Identifiant d'activité (préfixe « a » + horodatage + aléa). 🔌 Adaptez au format d'identifiant de votre CRM. */
export const idActivite = (): string => 'a' + Date.now().toString(36) + randomBytes(3).toString('hex')

export type PieceEmail = { nom: string; url: string; taille: number; doc?: string }
export type EmailAuto = {
  cid: string
  to: string
  subject: string
  body: string
  fichiers: PieceEmail[]
  /** Modèle (filtre et affichage) : code, a_signer, relance, progression_signe, progression_attente, signature (= document signé), refus, ancrage, integrite, export (lien de téléchargement d'un export). */
  modele: 'code' | 'a_signer' | 'relance' | 'progression_signe' | 'progression_attente' | 'signature' | 'signe' | 'refus' | 'ancrage' | 'integrite' | 'export'
  /** Données de mise en forme HTML (contrat src/signature/emails-contrat.ts), recopiées dans activities.mail.gabarit. */
  gabarit?: GabaritSignature
  /** Secrets du corps (jeton du lien) remplacés par « … » dans l'e-mail enregistré APRÈS l'envoi réel, par votre service d'envoi (texte ET gabarit). */
  masquerApresEnvoi?: string[]
  /** Champs supplémentaires de l'activité (ex. recapAncrages : période couverte par le récapitulatif des ancrages). */
  donnees?: Record<string, unknown>
}

/**
 * Met un e-mail en file : activité `mailauto` (auto, from = e-mail des réglages « entreprise »,
 * to, subject, body, time, attachments = noms, envoi 'a_envoyer', fichiers, modele). Votre service d'e-mail l'envoie
 * (voir BRANCHEMENTS.md, section 3).
 * Le verrou de synchronisation doit être pris. Renvoie l'id de l'activité.
 */
export async function mettreEnFileEmail(tx: TxSync, email: EmailAuto, maintenant = Date.now()): Promise<string> {
  const entreprise = await lireSection(tx, 'entreprise')
  const from = typeof entreprise.email === 'string' ? entreprise.email.trim() : ''
  const id = idActivite()
  const data = {
    id,
    cid: email.cid,
    date: jourParis(maintenant),
    type: 'mailauto',
    text: email.subject,
    mail: {
      auto: true,
      from,
      to: email.to,
      subject: email.subject,
      body: email.body,
      time: heureParis(maintenant).slice(0, 5),
      attachments: email.fichiers.map((f) => f.nom),
      envoi: 'a_envoyer',
      fichiers: email.fichiers,
      modele: email.modele,
      ...(email.gabarit ? { gabarit: email.gabarit } : {}),
      ...(email.masquerApresEnvoi?.length ? { masquerApresEnvoi: email.masquerApresEnvoi } : {}),
    },
    ...(email.donnees ?? {}),
  }
  const horloges = Object.fromEntries(Object.keys(data).map((k) => [k, maintenant]))
  await appliquerDansTransaction(tx, { appareil: 'serveur', operations: [{ opId: uuidv7(), collection: 'activities', id, champs: data, horloges, le: maintenant }] }, maintenant)
  return id
}

/** Lit un fichier du stockage (null s'il manque). */
export async function lireFichier(dossier: string, sha256: string): Promise<Buffer | null> {
  try {
    return await readFile(cheminFichier(dossier, sha256))
  } catch {
    return null
  }
}

export async function fichierPresent(dossier: string, sha256: string): Promise<boolean> {
  return stat(cheminFichier(dossier, sha256)).then(
    () => true,
    () => false,
  )
}

/** Marque de la table fichiers (colonne `versions`) : fichier de preuve immuable, jamais purgé ni retraité (versions d'image). */
export const MARQUE_IMMUABLE = 'immuable'

export const estImmuable = (versions: readonly string[] | null | undefined): boolean => !!versions?.includes(MARQUE_IMMUABLE)

/** Marque un fichier comme immuable (idempotent). */
export async function marquerImmuable(ex: Executeur, sha256: string): Promise<void> {
  await ex
    .update(fichiers)
    .set({ versions: sql`${fichiers.versions} || ${JSON.stringify([MARQUE_IMMUABLE])}::jsonb` })
    .where(and(eq(fichiers.sha256, sha256), sql`not (${fichiers.versions} ? ${MARQUE_IMMUABLE})`))
}

export type OptionsStockage = { immuable?: boolean }

/** Enregistre un fichier produit par le serveur comme un fichier reçu ; renvoie son empreinte. `immuable` : fichier de preuve. */
export async function stockerFichier(ex: Executeur, dossier: string, octets: Buffer, nom: string, type: string, pages?: number, options: OptionsStockage = {}): Promise<string> {
  const sha256 = createHash('sha256').update(octets).digest('hex')
  const cible = cheminFichier(dossier, sha256)
  if (!(await fichierPresent(dossier, sha256))) {
    await mkdir(dirname(cible), { recursive: true })
    const provisoire = `${cible}.${randomUUID()}.tmp`
    try {
      await writeFile(provisoire, octets, { flag: 'wx' })
      await rename(provisoire, cible)
    } catch (e) {
      await rm(provisoire, { force: true })
      throw e
    }
  }
  await ex
    .insert(fichiers)
    .values({ sha256, nom, type, taille: octets.byteLength, pages: pages ?? null, versions: options.immuable ? ['orig', MARQUE_IMMUABLE] : ['orig'] })
    .onConflictDoNothing()
  if (options.immuable) await marquerImmuable(ex, sha256)
  return sha256
}

export const urlFichier = (sha256: string): string => `/api/files/${sha256}?v=orig`
