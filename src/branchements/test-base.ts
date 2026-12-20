/**
 * Base de test (tests d'intégration) : TEST_DATABASE_URL, créée et migrée automatiquement (dossier ./migrations) au
 * premier test. Toute base dont le nom ne finit pas par « _test » est refusée. Sans base joignable, ces tests sont
 * sautés (les tests purs tournent quand même).
 * Exemple : TEST_DATABASE_URL=postgres://moi:motdepasse@127.0.0.1:5432/signature_test npm test
 */
import { resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import * as schema from '@/schema'
import type { BaseSync } from '@/branchements/moteur-crm'

export const URL_TEST = process.env.TEST_DATABASE_URL ?? ''
const VERROU_PREPARATION = 7_316_900

async function preparer(): Promise<boolean> {
  if (!URL_TEST) return false
  const nom = decodeURIComponent(new URL(URL_TEST).pathname.replace(/^\//, ''))
  if (!/_test$/.test(nom)) {
    console.error(`[tests] base « ${nom} » refusée : seule une base dont le nom finit par « _test » peut servir aux tests.`)
    return false
  }
  const admin = new URL(URL_TEST)
  admin.pathname = '/postgres'
  const serveur = new Pool({ connectionString: admin.toString(), max: 1, connectionTimeoutMillis: 1000 })
  try {
    const c = await serveur.connect()
    try {
      await c.query('select pg_advisory_lock($1)', [VERROU_PREPARATION])
      const r = await c.query('select 1 from pg_database where datname = $1', [nom])
      if (!r.rowCount) await c.query(`create database "${nom.replace(/"/g, '""')}"`)
      const pool = new Pool({ connectionString: URL_TEST, max: 1, connectionTimeoutMillis: 2000 })
      try {
        await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'migrations') })
      } finally {
        await pool.end()
      }
      return true
    } finally {
      await c.query('select pg_advisory_unlock($1)', [VERROU_PREPARATION]).catch(() => {})
      c.release()
    }
  } catch {
    return false
  } finally {
    await serveur.end()
  }
}

let preparation: Promise<boolean> | null = null
export function baseTestDisponible(): Promise<boolean> {
  return (preparation ??= preparer())
}

export function ouvrirBaseTest(): { pool: Pool; base: BaseSync } {
  const pool = new Pool({ connectionString: URL_TEST || 'postgres://invalide@127.0.0.1:1/aucune_test', max: 3 })
  return { pool, base: drizzle(pool, { schema, casing: 'snake_case' }) }
}
