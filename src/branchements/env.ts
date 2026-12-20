/**
 * 🔌 À BRANCHER — variables d'environnement lues par le module (serveur uniquement, jamais côté navigateur).
 * Exemple complet : .env.exemple à la racine du dépôt.
 */
import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  /** Base PostgreSQL (tables de @/schema). */
  DATABASE_URL: z.url(),
  /** Dossier des fichiers stockés par empreinte (PDF à signer, PDF signés, preuves) : STORAGE_DIR/aa/bb/<sha256>. */
  STORAGE_DIR: z.string().min(1),
  /** Adresse de VOTRE CRM (back-office) : seules les requêtes de cet hôte passent `gardeCrm` (ex. vérification d'un PDF). */
  CRM_URL: z.url(),
  /** Adresse PUBLIQUE des pages de signature (lien envoyé aux signataires) : https://XXXX.fr → /signer/<jeton>. */
  ESPACE_URL: z.url(),
  /** Dossier des clés (autorité de certification + clé de scellement, PKCS#12) ; défaut STORAGE_DIR/../cles. */
  SIGN_DIR: z.string().optional(),
  /** Mot de passe des clés (12 caractères minimum, 32 conseillés ; jamais dans Git). */
  SIGN_P12_PASSWORD: z.string().optional(),
})

export type Env = z.infer<typeof schema>
let cache: Env | null = null

/** Valide un jeu de variables (erreur explicite si une variable manque). */
export function validerEnv(source: Record<string, string | undefined>): Env {
  return schema.parse(source)
}

export function env(): Env {
  if (!cache) cache = validerEnv(process.env)
  return cache
}
