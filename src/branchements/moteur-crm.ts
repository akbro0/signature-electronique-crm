/**
 * 🔌 À BRANCHER — écriture dans les données de VOTRE CRM (implémentation de référence sur la table `elements`).
 *
 * Le module n'écrit dans le CRM que par ces deux fonctions :
 * - `prendreVerrouSync(tx)` : verrou de transaction qui sérialise les écritures (évite deux mises à jour concurrentes
 *   du même document) ;
 * - `appliquerDansTransaction(tx, { operations })` : chaque opération fusionne `champs` (premier niveau) dans
 *   l'élément `collection`/`id` (création s'il n'existe pas). `horloges` : horodatage de chaque champ (ms) ; le plus
 *   récent gagne, champ par champ (utile si des appareils hors ligne écrivent aussi dans le CRM).
 * Dans votre CRM : remplacez le corps de ces fonctions par vos propres mises à jour (ex. UPDATE documents SET statut…).
 */
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type * as schema from '@/schema'
import { elements } from '@/schema'

export type BaseSync = NodePgDatabase<typeof schema>
export type TxSync = Parameters<Parameters<BaseSync['transaction']>[0]>[0]

/** Numéro du verrou consultatif PostgreSQL des écritures dans le CRM (à changer s'il entre en conflit chez vous). */
export const VERROU_SYNC = 7_316_001

export type Operation = { opId: string; collection: string; id: string; champs: Record<string, unknown>; horloges?: Record<string, number>; le?: number }
export type RequetePush = { appareil: string; operations: Operation[] }
export type BilanPush = { touches: { collection: string; id: string }[] }

export async function prendreVerrouSync(tx: TxSync): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${VERROU_SYNC})`)
}

/** Applique les opérations dans la transaction en cours (le verrou doit être pris). */
export async function appliquerDansTransaction(tx: TxSync, requete: RequetePush, maintenant = Date.now()): Promise<BilanPush> {
  const touches: BilanPush['touches'] = []
  for (const op of requete.operations) {
    const horloges = op.horloges ?? Object.fromEntries(Object.keys(op.champs).map((k) => [k, op.le ?? maintenant]))
    const [l] = await tx
      .select({ data: elements.data, horloges: elements.horloges })
      .from(elements)
      .where(and(eq(elements.collection, op.collection), eq(elements.id, op.id)))
      .for('update')
    if (l) {
      // Le plus récent gagne, champ par champ : une écriture plus ancienne (appareil resté hors ligne) n'écrase pas
      // une valeur plus récente (ex. `sig.enveloppeId` posé par le serveur).
      const data = { ...(l.data && typeof l.data === 'object' && !Array.isArray(l.data) ? (l.data as Record<string, unknown>) : {}) }
      const actuelles = { ...(l.horloges ?? {}) }
      for (const [champ, valeur] of Object.entries(op.champs)) {
        const h = horloges[champ] ?? maintenant
        if (actuelles[champ] !== undefined && h < actuelles[champ]!) continue
        data[champ] = valeur
        actuelles[champ] = h
      }
      await tx
        .update(elements)
        .set({ data, horloges: actuelles, modifieLe: new Date(maintenant) })
        .where(and(eq(elements.collection, op.collection), eq(elements.id, op.id)))
    } else {
      await tx.insert(elements).values({ collection: op.collection, id: op.id, data: { ...op.champs }, horloges, modifieLe: new Date(maintenant) })
    }
    touches.push({ collection: op.collection, id: op.id })
  }
  return { touches }
}

/** Même chose dans sa propre transaction, verrou compris (utilisé par les tests pour préparer les données). */
export async function appliquerOperations(base: BaseSync, requete: RequetePush, maintenant = Date.now()): Promise<BilanPush> {
  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    return appliquerDansTransaction(tx, requete, maintenant)
  })
}
