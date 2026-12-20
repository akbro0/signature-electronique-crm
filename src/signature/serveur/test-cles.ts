/**
 * Clés de TEST : autorité, clé de scellement et clé journal dans un dossier temporaire, enregistrées
 * dans la base de test sous des identifiants uniques ; la clé journal est imposée au processus (imposerCleJournal) le
 * temps du test. Le matériel RSA 3072 (coûteux) est généré UNE fois par machine dans un cache du dossier temporaire
 * (os.tmpdir()/cles-test-cache-v1, mot de passe de test fixe) et recopié pour chaque fichier de test.
 * Réservé aux tests Vitest (jamais importé par le code de production).
 */
import { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq, inArray } from 'drizzle-orm'
import { clesSignature } from '@/schema'
import { genererAutorite, genererCleScellement, lireAutorite, type Autorite } from '@/signature/serveur/ca'
import { ALGORITHME_CLE, chargerCles, cheminP12, empreinteCertificat, FICHIER_CA_CERT, FICHIER_CA_CLE, oublierClesEnCache, type Cles } from '@/signature/serveur/cles'
import { imposerCleJournal } from '@/signature/serveur/journal'
import type { Executeur } from '@/signature/serveur/types'

export const MOT_DE_PASSE_TEST = 'mot-de-passe-de-test-123'
const CACHE = join(tmpdir(), 'cles-test-cache-v1')
const MODELE_SIGN = 'sign-2026-00'
const MODELE_JOURNAL = 'journal-2026-00'

export type ClesDeTest = {
  dossierCles: string
  motDePasse: string
  autorite: Autorite
  scellement: Cles
  journal: Cles
  keyId: string
  keyIdJournal: string
  nettoyer(): Promise<void>
}

/** Matériel RSA du cache (créé atomiquement s'il manque ou s'il est illisible). */
async function materielDeCache(): Promise<Autorite> {
  const lire = async () => {
    const a = await lireAutorite(CACHE)
    if (!a) return null
    await readFile(join(CACHE, `${MODELE_SIGN}.p12`))
    await readFile(join(CACHE, `${MODELE_JOURNAL}.p12`))
    return a
  }
  const existante = await lire().catch(() => null)
  if (existante) return existante
  const provisoire = `${CACHE}.tmp-${process.pid}-${Date.now()}`
  await mkdir(provisoire, { recursive: true, mode: 0o700 })
  const autorite = genererAutorite(MOT_DE_PASSE_TEST)
  await writeFile(join(provisoire, FICHIER_CA_CERT), autorite.certificatPem, { mode: 0o600 })
  await writeFile(join(provisoire, FICHIER_CA_CLE), autorite.clePem, { mode: 0o600 })
  for (const id of [MODELE_SIGN, MODELE_JOURNAL]) await writeFile(join(provisoire, `${id}.p12`), genererCleScellement(autorite, MOT_DE_PASSE_TEST, id).p12, { mode: 0o600 })
  try {
    await rename(provisoire, CACHE)
  } catch {
    await rm(provisoire, { recursive: true, force: true }) // un autre fichier de test a gagné la course
  }
  const finale = await lire().catch(() => null)
  if (!finale) throw new Error('Cache des clés de test illisible.')
  return finale
}

/** Prépare autorité + clés (identifiants uniques par appel) dans un dossier temporaire et impose la clé journal au processus. */
export async function preparerClesDeTest(ex: Executeur, numero = 100 + (Date.now() % 1_000_000)): Promise<ClesDeTest> {
  const autorite = await materielDeCache()
  const dossierCles = await mkdtemp(join(tmpdir(), 'cles-test-'))
  const keyId = `sign-2026-${numero}`
  const keyIdJournal = `journal-2026-${numero}`
  await copyFile(join(CACHE, FICHIER_CA_CERT), join(dossierCles, FICHIER_CA_CERT))
  await copyFile(join(CACHE, FICHIER_CA_CLE), join(dossierCles, FICHIER_CA_CLE))
  await copyFile(join(CACHE, `${MODELE_SIGN}.p12`), cheminP12(dossierCles, keyId))
  await copyFile(join(CACHE, `${MODELE_JOURNAL}.p12`), cheminP12(dossierCles, keyIdJournal))
  oublierClesEnCache()
  const scellement = await chargerCles(ex, { dossier: dossierCles, motDePasse: MOT_DE_PASSE_TEST, keyId })
  const journal = await chargerCles(ex, { dossier: dossierCles, motDePasse: MOT_DE_PASSE_TEST, keyId: keyIdJournal })
  await ex.insert(clesSignature).values([
    { id: keyId, certificatPem: scellement.certificatPem, empreinte: empreinteCertificat(scellement.certificatPem), algorithme: ALGORITHME_CLE, actif: true },
    { id: keyIdJournal, certificatPem: journal.certificatPem, empreinte: empreinteCertificat(journal.certificatPem), algorithme: ALGORITHME_CLE, actif: true },
  ])
  imposerCleJournal(journal)
  return {
    dossierCles,
    motDePasse: MOT_DE_PASSE_TEST,
    autorite,
    scellement,
    journal,
    keyId,
    keyIdJournal,
    async nettoyer() {
      imposerCleJournal(null)
      oublierClesEnCache()
      await ex.delete(clesSignature).where(inArray(clesSignature.id, [keyId, keyIdJournal]))
      await rm(dossierCles, { recursive: true, force: true })
    },
  }
}

export const supprimerCle = (ex: Executeur, keyId: string) => ex.delete(clesSignature).where(eq(clesSignature.id, keyId))
