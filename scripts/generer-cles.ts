/**
 * Autorité de certification et clés du module (« sign-AAAA-NN » pour le scellement, « journal-AAAA-NN » pour le journal
 * signé et les ancrages). SÉPARATION DES USAGES : une clé par usage, l'usage est dans l'identifiant.
 * Usage (sur le serveur, avec l'utilisateur du service ; jamais dans Git) :
 *   npm run cles                                  (lit .env à la racine, ou le fichier désigné par ENV_FILE)
 *   Sans option : crée l'autorité si besoin, puis chaque clé MANQUANTE (scellement et/ou journal) ; idempotent.
 *   --nouvelle            : renouvelle les deux clés (les anciennes deviennent inactives, certificats conservés)
 *   --usage scellement|journal : limite l'action (création ou --nouvelle) à cet usage
 *   --revoquer <id>       : révoque une clé (inactive, revoqueLe) ; les documents et journaux déjà signés restent vérifiables
 *   --annee AAAA
 * Lit DATABASE_URL, SIGN_P12_PASSWORD (12 caractères au moins), SIGN_DIR (défaut STORAGE_DIR/../cles).
 * Fichiers créés avec les droits 600 (dossier 700), jamais écrasés. Les tables doivent exister (migrations/).
 */
import { access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, desc, eq, like } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from '../src/schema'
import { clesSignature } from '../src/schema'
import { MARQUE } from '../src/marque'
import { genererAutorite, genererCleScellement, identifiantCle, installerCleScellement, lireAutorite, ecrireAutorite, type Autorite } from '../src/signature/serveur/ca'
import { cheminP12, dossierCles, FICHIER_CA_CERT, PREFIXE_CLE, revoquerCle, usageDeCle, type UsageCle } from '../src/signature/serveur/cles'

/** Charge .env (racine du dépôt) s'il existe ; les variables déjà présentes ne sont jamais écrasées. */
function chargerEnv(): void {
  const fichier = process.env.ENV_FILE || resolve(process.cwd(), '.env')
  if (existsSync(fichier)) process.loadEnvFile(fichier)
}

function urlBaseObligatoire(): string {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL est absente (fichier .env ou variable d’environnement).')
    process.exit(1)
  }
  return url
}

type Base = ReturnType<typeof drizzle<typeof schema>>

const presente = (chemin: string) =>
  access(chemin).then(
    () => true,
    () => false,
  )

async function traiterUsage(base: Base, dossier: string, motDePasse: string, autorite: () => Promise<Autorite>, usage: UsageCle, annee: number, nouvelle: boolean): Promise<void> {
  const prefixe = PREFIXE_CLE[usage]
  const libelle = usage === 'journal' ? 'clé journal' : 'clé de scellement'
  const existantes = await base
    .select()
    .from(clesSignature)
    .where(like(clesSignature.id, `${prefixe}${annee}-%`))
    .orderBy(desc(clesSignature.id))
  const actives = await base
    .select({ id: clesSignature.id })
    .from(clesSignature)
    .where(and(eq(clesSignature.actif, true), like(clesSignature.id, `${prefixe}%`)))
  if (actives.length && !nouvelle) {
    for (const a of actives) {
      if (!(await presente(cheminP12(dossier, a.id)))) throw new Error(`${libelle} active ${a.id} enregistrée en base mais fichier ${cheminP12(dossier, a.id)} absent : restaurer le fichier, ou créer une nouvelle clé avec --nouvelle.`)
    }
    console.log(`${libelle} déjà active : ${actives.map((a) => a.id).join(', ')} (dossier ${dossier}). Rien à faire ; --nouvelle pour en créer une autre.`)
    return
  }
  const numero = existantes.length ? Number(existantes[0]!.id.slice(-2)) + 1 : 1
  const keyId = identifiantCle(annee, numero, usage)
  const chemin = cheminP12(dossier, keyId)
  if (await presente(chemin)) throw new Error(`${chemin} existe déjà : il n'est jamais écrasé.`)
  console.log(`Création de la ${libelle} ${keyId} (RSA 3072, PKCS#12)…`)
  const cle = genererCleScellement(await autorite(), motDePasse, keyId)
  await base.transaction(async (tx) => {
    if (nouvelle && actives.length) {
      await tx
        .update(clesSignature)
        .set({ actif: false, revoqueLe: new Date() })
        .where(and(eq(clesSignature.actif, true), like(clesSignature.id, `${prefixe}%`)))
      console.log(`${libelle} précédente désactivée : ${actives.map((a) => a.id).join(', ')} (les documents et journaux déjà signés restent vérifiables).`)
    }
    await installerCleScellement(tx, dossier, cle)
  })
  console.log(`${libelle} ${keyId} installée : ${chemin} (droits 600), certificat enregistré (empreinte ${cle.empreinte}).`)
}

async function main(): Promise<void> {
  chargerEnv()
  const args = process.argv.slice(2)
  const nouvelle = args.includes('--nouvelle')
  const iAnnee = args.indexOf('--annee')
  const annee = iAnnee >= 0 ? Number(args[iAnnee + 1]) : new Date().getFullYear()
  if (!Number.isInteger(annee) || annee < 2024 || annee > 2100) throw new Error('--annee AAAA invalide.')
  const iUsage = args.indexOf('--usage')
  const usageDemande = iUsage >= 0 ? args[iUsage + 1] : undefined
  if (usageDemande && usageDemande !== 'scellement' && usageDemande !== 'journal') throw new Error('--usage scellement|journal attendu.')
  const iRevoquer = args.indexOf('--revoquer')
  const aRevoquer = iRevoquer >= 0 ? args[iRevoquer + 1] : undefined
  if (iRevoquer >= 0 && (!aRevoquer || !usageDeCle(aRevoquer))) throw new Error('--revoquer <sign-AAAA-NN | journal-AAAA-NN> attendu.')
  const motDePasse = process.env.SIGN_P12_PASSWORD ?? ''
  if (motDePasse.length < 12) throw new Error('SIGN_P12_PASSWORD absent ou trop court (12 caractères au moins) (fichier .env ou variable d’environnement).')
  const dossier = dossierCles(process.env)

  const pool = new Pool({ connectionString: urlBaseObligatoire(), max: 1, connectionTimeoutMillis: 10_000 })
  const base = drizzle(pool, { schema, casing: 'snake_case' })
  try {
    if (aRevoquer) {
      if (!(await revoquerCle(base, aRevoquer))) throw new Error(`Clé ${aRevoquer} inconnue.`)
      console.log(`Clé ${aRevoquer} révoquée : plus jamais utilisée pour signer ; son certificat public reste en base (documents et journaux vérifiables). Créer une clé de remplacement : relancer ce script sans option.`)
      return
    }
    let autoriteLue: Autorite | null = null
    const autorite = async (): Promise<Autorite> => {
      if (autoriteLue) return autoriteLue
      autoriteLue = await lireAutorite(dossier)
      if (!autoriteLue) {
        console.log(`Création de l'autorité ${MARQUE.nomSign} (RSA 3072, 10 ans) dans ${dossier}…`)
        autoriteLue = genererAutorite(motDePasse)
        await ecrireAutorite(dossier, autoriteLue)
      } else console.log(`Autorité ${MARQUE.nomSign} existante : ${dossier}/${FICHIER_CA_CERT}.`)
      return autoriteLue
    }
    const usages: UsageCle[] = usageDemande ? [usageDemande as UsageCle] : ['scellement', 'journal']
    for (const usage of usages) await traiterUsage(base, dossier, motDePasse, autorite, usage, annee, nouvelle)
  } finally {
    await pool.end()
  }
}

main().catch((e) => {
  console.error('Échec :', e instanceof Error ? e.message : String(e))
  process.exit(1)
})
