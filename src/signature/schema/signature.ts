/**
 * CONTRAT PARTAGÉ — tables de la signature électronique intégrée.
 */
import { pgTable, text, timestamp, integer, jsonb, boolean, index, bigserial } from 'drizzle-orm/pg-core'

export const enveloppes = pgTable(
  'enveloppes',
  {
    id: text().primaryKey(), // UUID v7
    documentId: text().notNull(), // elements.id (collection docs)
    compteId: text().notNull(), // cid
    fournisseur: text({ enum: ['interne', 'prestataire'] }).notNull().default('interne'),
    statut: text().notNull().default('envoyee'), // StatutEnveloppe
    message: text().notNull().default(''),
    signataireNom: text().notNull(),
    signataireEmail: text().notNull(),
    jetonHash: text().notNull(), // sha256 du jeton du lien (jamais le jeton)
    expireLe: timestamp({ withTimezone: true }).notNull(),
    champs: jsonb().$type<unknown[]>().notNull().default([]), // ChampSignature[]
    fichierOrigSha: text().notNull(), // PDF envoyé
    hashOrig: text().notNull(),
    fichierSigneSha: text(),
    hashSigned: text(),
    fichierCertificatSha: text(),
    fichierZipSha: text(),
    seal: text(),
    cleId: text(),
    preuveId: text(),
    lectureCompleteLe: timestamp({ withTimezone: true }),
    ouvertLe: timestamp({ withTimezone: true }),
    signeLe: timestamp({ withTimezone: true }),
    creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.documentId), index().on(t.statut), index().on(t.jetonHash)],
)

/** Codes à usage unique envoyés par e-mail (hachés). */
export const codesSignature = pgTable('codes_signature', {
  id: text().primaryKey(),
  enveloppeId: text().notNull(),
  hash: text().notNull(),
  expireLe: timestamp({ withTimezone: true }).notNull(),
  essais: integer().notNull().default(0),
  valideLe: timestamp({ withTimezone: true }),
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
})

/** Journal chaîné, en ajout seul (jamais modifié ni supprimé). */
export const evenementsPreuve = pgTable(
  'evenements_preuve',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    enveloppeId: text().notNull(),
    n: integer().notNull(),
    type: text().notNull(),
    le: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ip: text(),
    appareil: text(),
    os: text(),
    navigateur: text(),
    details: jsonb().$type<Record<string, unknown>>(),
    precedent: text().notNull(),
    empreinte: text().notNull(),
  },
  (t) => [index().on(t.enveloppeId, t.n)],
)

/** Clés de scellement de l'outil (le PKCS#12 est sur disque, protégé par SIGN_P12_PASSWORD ; ici le certificat public). */
export const clesSignature = pgTable('cles_signature', {
  id: text().primaryKey(), // 'SIGN-AAAA-NN'
  certificatPem: text().notNull(),
  empreinte: text().notNull(), // sha256 du certificat DER
  algorithme: text().notNull(),
  actif: boolean().notNull().default(true),
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
  revoqueLe: timestamp({ withTimezone: true }),
})

/** Sessions de signature (après code validé), courtes. */
export const sessionsSignature = pgTable('sessions_signature', {
  id: text().primaryKey(),
  enveloppeId: text().notNull(),
  expireLe: timestamp({ withTimezone: true }).notNull(),
  creeLe: timestamp({ withTimezone: true }).notNull().defaultNow(),
})
