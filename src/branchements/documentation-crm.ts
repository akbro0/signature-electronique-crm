/**
 * Rangement d'un fichier produit par le serveur dans la Documentation du CRM (bibliothèque de documents du CRM :
 * collections library.folders { id, name, parent } et library.files { id, folder, name, size, date, ai, src, url,
 * tags, desc }, selon le découpage de votre CRM), écrit par le moteur de synchronisation (appareil « serveur ») pour
 * apparaître dans le CRM comme un document ajouté à la main. Dossiers retrouvés par leur nom (créés s'ils manquent),
 * fichier retrouvé par son URL : rangement idempotent. Le verrou de synchronisation doit être pris.
 */
import { randomBytes } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { elements } from '@/schema'
import { appliquerDansTransaction, type TxSync } from '@/branchements/moteur-crm'
import { jourParis } from '@/signature/serveur/contexte'
import { MARQUE } from '@/marque'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const DOSSIER_JOURNAL_PREUVE = `${MARQUE.nomSign} — Journal de preuve`

/** Identifiants comme uid('lf') / uid('lb') du CRM. */
const uid = (p: string): string => p + Date.now().toString(36) + randomBytes(3).toString('hex')

async function creer(tx: TxSync, collection: string, data: Record<string, unknown>, maintenant: number): Promise<void> {
  const horloges = Object.fromEntries(Object.keys(data).map((k) => [k, maintenant]))
  await appliquerDansTransaction(tx, { appareil: 'serveur', operations: [{ opId: uuidv7(), collection, id: String(data.id), champs: data, horloges, le: maintenant }] }, maintenant)
}

/** Dossier `nom` sous `parent` ('' = racine) : retrouvé par son nom, sinon créé. Renvoie son id. */
async function dossierNomme(tx: TxSync, nom: string, parent: string, maintenant: number): Promise<string> {
  const [d] = await tx
    .select({ id: elements.id })
    .from(elements)
    .where(and(eq(elements.collection, 'library.folders'), isNull(elements.supprimeLe), sql`${elements.data}->>'name' = ${nom}`, sql`coalesce(${elements.data}->>'parent', '') = ${parent}`))
    .orderBy(elements.id)
    .limit(1)
  if (d) return d.id
  const id = uid('lf')
  await creer(tx, 'library.folders', { id, name: nom, parent }, maintenant)
  return id
}

export type Rangement = { fichierId: string; dossierId: string; cree: boolean }

/**
 * Range un fichier stocké (URL /api/files/<sha>?v=orig) dans « <racine> / <AAAA-MM> » de la Documentation.
 * Déjà présent (même URL, non supprimé) : rien n'est réécrit.
 */
export async function rangerDansDocumentation(
  tx: TxSync,
  f: { url: string; nom: string; taille: number; desc?: string },
  maintenant: number,
  racine = DOSSIER_JOURNAL_PREUVE,
): Promise<Rangement> {
  const [deja] = await tx
    .select({ id: elements.id, data: elements.data })
    .from(elements)
    .where(and(eq(elements.collection, 'library.files'), isNull(elements.supprimeLe), sql`${elements.data}->>'url' = ${f.url}`))
    .limit(1)
  if (deja) return { fichierId: deja.id, dossierId: String((deja.data as Record<string, unknown>).folder ?? ''), cree: false }
  const jour = jourParis(maintenant)
  const dossierRacine = await dossierNomme(tx, racine, '', maintenant)
  const dossierMois = await dossierNomme(tx, jour.slice(0, 7), dossierRacine, maintenant)
  const fichierId = uid('lb')
  // ✏️ À REMPLACER : étiquette = MARQUE.nomSign (src/marque.ts)
  await creer(tx, 'library.files', { id: fichierId, folder: dossierMois, name: f.nom, size: f.taille, date: jour, ai: 'exclu', src: '', url: f.url, tags: MARQUE.nomSign, desc: f.desc ?? '' }, maintenant)
  return { fichierId, dossierId: dossierMois, cree: true }
}
