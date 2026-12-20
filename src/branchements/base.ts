/**
 * 🔌 À BRANCHER — accès à la base PostgreSQL (Drizzle ORM).
 * `db()` est paresseuse : aucune connexion n'est ouverte à l'import. Variable : DATABASE_URL (src/branchements/env.ts).
 * Si votre CRM a déjà un client Drizzle, faites pointer `db()` dessus (en ajoutant les tables de `@/schema`).
 */
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from '@/schema'
import { env } from '@/branchements/env'

export type Db = NodePgDatabase<typeof schema>
const g = globalThis as unknown as { __signaturePool?: Pool; __signatureDb?: Db }

export function db(): Db {
  if (!g.__signatureDb) {
    g.__signaturePool = new Pool({ connectionString: env().DATABASE_URL, max: 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 })
    g.__signatureDb = drizzle(g.__signaturePool, { schema, casing: 'snake_case' })
  }
  return g.__signatureDb
}

export function pool(): Pool {
  db()
  return g.__signaturePool as Pool
}
