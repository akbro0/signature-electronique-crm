/**
 * CONTRAT PARTAGÉ — tables ajoutées pour le module de signature complet (plusieurs signataires, journal signé…).
 * `enveloppes` (signature.ts) reste la table maîtresse ; ses colonnes signataireNom/signataireEmail
 * désignent désormais le PREMIER signataire (compatibilité) ; la liste complète est dans `signataires`.
 */
import { pgTable, text, timestamp, integer, jsonb, boolean, index, bigserial } from 'drizzle-orm/pg-core'

export const signataires = pgTable(
  'signataires',
  {
    id: text().primaryKey(),
    enveloppeId: text().notNull(),
    type: text().notNull(), // TypeSignataire
    prenom: text().notNull(),
    nom: text().notNull(),
    societe: text(),
    fonction: text(),
    role: text(),
    email: text().notNull(),
    telephone: text(),
    qualite: text(),
    ordre: integer(),
    obligatoire: boolean().notNull().default(true),
    statut: text().notNull().default('en_attente'),
    jetonHash: text().notNull(), // lien personnel (sha256)
    expireLe: timestamp({ withTimezone: true }).notNull(),
    ouvertLe: timestamp({ withTimezone: true }),
    lectureCompleteLe: timestamp({ withTimezone: true }),
    signeLe: timestamp({ withTimezone: true }),
    refuseLe: timestamp({ withTimezone: true }),
    motifRefus: text(),
    commentaireRefus: text(),
    imageSignatureSha: text(), // dessin validé
    certificatPem: text(), // certificat personnel à usage unique
    certificatEmpreinte: text(),
    hashSignature: text(), // empreinte du PDF après signature de ce signataire
    creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.enveloppeId), index().on(t.jetonHash)],
)

/** Jetons courts du QR code (dessin sur téléphone), 10 min, usage unique. */
export const jetonsDessin = pgTable(
  'jetons_dessin',
  {
    id: text().primaryKey(),
    enveloppeId: text().notNull(),
    signataireId: text().notNull(),
    hash: text().notNull(),
    expireLe: timestamp({ withTimezone: true }).notNull(),
    utiliseLe: timestamp({ withTimezone: true }),
    creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.hash)],
)

/** Versions d'un document signé : toute modification après signature = nouvelle version. */
export const versionsDocuments = pgTable('versions_documents', {
  id: text().primaryKey(),
  documentId: text().notNull(),
  version: integer().notNull(),
  versionPrecedente: text(),
  fichierSha: text().notNull(),
  motif: text(),
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
})

/** Ancrage quotidien de la tête du journal (preuve externe au serveur, sans tiers). */
export const ancragesJournal = pgTable('ancrages_journal', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  le: timestamp({ withTimezone: true }).notNull().defaultNow(),
  tete: text().notNull(), // empreinte de la dernière entrée de journal toutes enveloppes
  nombreEntrees: integer().notNull(),
  fichierSha: text(), // fichier scellé déposé dans le stockage
  emailActiviteId: text(), // e-mail quotidien à l'entreprise
  signature: text().notNull(), // signé par la clé journal
  cleJournalId: text().notNull(),
})

/** Vérifications d'intégrité hebdomadaires. */
export const verificationsIntegrite = pgTable('verifications_integrite', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  le: timestamp({ withTimezone: true }).notNull().defaultNow(),
  enveloppesVerifiees: integer().notNull(),
  ecarts: jsonb().$type<unknown[]>().notNull().default([]),
  ok: boolean().notNull(),
})

/** Codes SMS (prêt, inactif tant qu'aucun fournisseur). */
export const codesSms = pgTable('codes_sms', {
  id: text().primaryKey(),
  signataireId: text().notNull(),
  numero: text().notNull(),
  hash: text().notNull(),
  expireLe: timestamp({ withTimezone: true }).notNull(),
  essais: integer().notNull().default(0),
  valideLe: timestamp({ withTimezone: true }),
  fournisseur: text().notNull(),
  erreur: text(),
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
})
