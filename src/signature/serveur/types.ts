/** Types communs du moteur de signature (serveur). */
import type { BaseSync, TxSync } from '@/branchements/moteur-crm'

/** Base ou transaction en cours : toutes les fonctions du moteur acceptent l'une ou l'autre. */
export type Executeur = BaseSync | TxSync

/** Contexte d'une action du signataire (requête HTTP) ; jamais de secret. */
export type Contexte = { ip?: string; userAgent?: string }

/** Imprimante PDF (Chromium en production, simulée dans les tests) : même forme que la classe Imprimante de src/branchements/impression.ts. */
export type Imprimeur = {
  imprimer(html: string, resoudre: (sha256: string, version: 'orig' | 'display' | 'thumb') => Promise<{ type: string; octets: Buffer } | null>): Promise<Buffer>
  fermer(): Promise<void>
}
