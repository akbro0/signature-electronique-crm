/**
 * 🔌 À BRANCHER — tables minimales qui représentent VOTRE CRM (implémentation de référence).
 *
 * Le module lit et écrit des « éléments » de votre CRM : le document à signer (collection `docs`), le client
 * (collection `contacts`), les réglages (collection `settings`, sections `entreprise` et `crm`), et il ajoute des
 * activités (collection `activities` : e-mails à envoyer, refus…). Ici, tout est rangé dans une table générique
 * `elements` (collection, id, données JSON). Dans votre CRM, remplacez l'accès à ces données dans
 * src/branchements/documents-crm.ts et src/branchements/moteur-crm.ts (la forme exacte des données lues et écrites
 * est décrite dans BRANCHEMENTS.md).
 *
 * `fichiers` : registre des fichiers stockés par empreinte SHA-256 (PDF à signer, PDF signés, preuves).
 * `limites_debit` : compteurs anti-abus (codes faux, envois de code…).
 */
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

export const elements = pgTable(
  'elements',
  {
    collection: text().notNull(), // 'docs', 'contacts', 'settings', 'activities', 'library.files', 'library.folders'
    id: text().notNull(),
    data: jsonb().$type<unknown>().notNull(),
    horloges: jsonb().$type<Record<string, number>>().notNull().default({}),
    modifieLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
    supprimeLe: timestamp({ withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.collection, t.id] }), index().on(t.collection)],
)

export const fichiers = pgTable('fichiers', {
  sha256: text().primaryKey(),
  nom: text().notNull(),
  type: text().notNull(),
  taille: integer().notNull(),
  pages: integer(),
  versions: jsonb().$type<string[]>().notNull().default([]), // 'orig' (+ 'immuable' pour une preuve)
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
})

export const limitesDebit = pgTable('limites_debit', {
  cle: text().primaryKey(),
  compte: integer().notNull().default(0),
  fenetreDebut: timestamp({ withTimezone: true }).notNull(),
  bloqueJusqua: timestamp({ withTimezone: true }),
})
