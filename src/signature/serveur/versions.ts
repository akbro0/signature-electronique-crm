/**
 * Chaîne du document et versions : l'empreinte initiale (hashOrig) est prise dès le dépôt du PDF et portée
 * par l'entrée 'envoi' du journal ; toute modification d'un document SIGNÉ crée une version liée dans
 * versions_documents (ajout seul, migration 0006) — jamais de modification silencieuse. Le worker des rapports PDF
 * (pdf-rapport.ts) appelle protegerDocumentSigne au lieu d'écraser l'URL d'un rapport déjà signé.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { enveloppes, versionsDocuments } from '@/schema'
import { journaliser, type OptionsJournal } from '@/signature/serveur/journal'
import type { Executeur } from '@/signature/serveur/types'

export type VersionDocument = typeof versionsDocuments.$inferSelect

/** Statut, dans le CRM, d'un document signé (papier ou électronique). */
export const estDocumentSigne = (data: Record<string, unknown> | null | undefined): boolean => !!data && data.status === 'signé'

export async function listerVersions(ex: Executeur, documentId: string): Promise<VersionDocument[]> {
  return ex.select().from(versionsDocuments).where(eq(versionsDocuments.documentId, documentId)).orderBy(desc(versionsDocuments.version))
}

export async function derniereVersion(ex: Executeur, documentId: string): Promise<VersionDocument | null> {
  const [v] = await ex.select().from(versionsDocuments).where(eq(versionsDocuments.documentId, documentId)).orderBy(desc(versionsDocuments.version)).limit(1)
  return v ?? null
}

/**
 * Enregistre une nouvelle version d'un document (fichier `fichierSha`, motif) liée à la précédente, et l'inscrit au
 * journal des enveloppes signées de ce document ('nouvelle_version'). Idempotent : si la dernière version porte déjà
 * ce fichier, elle est renvoyée telle quelle (créée = false).
 */
export async function nouvelleVersion(ex: Executeur, documentId: string, fichierSha: string, motif: string, maintenant = Date.now(), options: OptionsJournal = {}): Promise<{ version: VersionDocument; creee: boolean }> {
  return ex.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'versions:' + documentId}))`)
    const precedente = await derniereVersion(tx, documentId)
    if (precedente && precedente.fichierSha === fichierSha) return { version: precedente, creee: false }
    const [version] = await tx
      .insert(versionsDocuments)
      .values({ id: uuidv7(), documentId, version: (precedente?.version ?? 0) + 1, versionPrecedente: precedente?.id ?? null, fichierSha, motif: motif.slice(0, 500), creeLe: new Date(maintenant) })
      .returning()
    const signees = await tx.select({ id: enveloppes.id }).from(enveloppes).where(and(eq(enveloppes.documentId, documentId), inArray(enveloppes.statut, ['signee'])))
    for (const e of signees) {
      await journaliser(tx, e.id, { type: 'nouvelle_version', details: { version: version!.version, versionPrecedente: precedente?.id ?? null, fichierSha, motif: motif.slice(0, 500) } }, maintenant, options)
    }
    return { version: version!, creee: true }
  })
}

/**
 * Garde du worker des rapports : si le document est signé, le nouveau PDF devient une VERSION (non attachée au
 * document : l'URL signée reste intacte) et la fonction renvoie true (« protégé » : ne pas écraser).
 */
export async function protegerDocumentSigne(ex: Executeur, documentId: string, data: Record<string, unknown> | null | undefined, nouveauFichierSha: string, motif: string, maintenant = Date.now()): Promise<boolean> {
  if (!estDocumentSigne(data)) return false
  await nouvelleVersion(ex, documentId, nouveauFichierSha, motif, maintenant)
  return true
}

