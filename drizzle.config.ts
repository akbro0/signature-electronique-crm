import { defineConfig } from 'drizzle-kit'

/** Migrations SQL des tables du module (dossier ./migrations) : `npm run migrations` après une modification de src/schema.ts. */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  casing: 'snake_case',
})
