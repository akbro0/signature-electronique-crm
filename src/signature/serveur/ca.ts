/**
 * Autorité de certification de l'outil et certificats de scellement (node-forge pour le X.509 / PKCS#12, node:crypto pour les paires de
 * clés RSA 3072, bien plus rapide). Utilisé par scripts/generer-ca.ts et par les tests (CA de test dans un dossier temporaire).
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import forge from 'node-forge'
import { clesSignature } from '@/schema'
import { ALGORITHME_CLE, cheminP12, empreinteCertificat, FICHIER_CA_CERT, FICHIER_CA_CLE, NOM_AUTORITE, PREFIXE_CLE, usageDeCle, type UsageCle } from '@/signature/serveur/cles'
import type { Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

export const VALIDITE_CA_ANS = 10
export const VALIDITE_SCELLEMENT_ANS = 5
const TAILLE_RSA = 3072

/** Paire RSA 3072 (générateur CSPRNG de node:crypto), convertie pour node-forge (X.509, PKCS#12). */
export function paireRsa(): { prive: forge.pki.rsa.PrivateKey; publique: forge.pki.rsa.PublicKey } {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: TAILLE_RSA })
  const prive = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }) as string)
  return { prive, publique: forge.pki.setRsaPublicKey(prive.n, prive.e) }
}

export const numeroSerie = (): string => '01' + randomBytes(15).toString('hex') // positif, 16 octets

export function attributs(cn: string, supplement: forge.pki.CertificateField[] = []): forge.pki.CertificateField[] {
  // ✏️ À REMPLACER : organisation (O) des certificats = MARQUE.nom (src/marque.ts), ex. Exemple
  return [{ name: 'commonName', value: cn }, ...supplement, { name: 'organizationName', value: MARQUE.nom }, { name: 'countryName', value: 'FR' }]
}

const LIBELLE_USAGE: Record<UsageCle, string> = { scellement: 'scellement des documents et sceau de preuve', journal: 'signature du journal de preuve et des ancrages' }

export type Autorite = { certificatPem: string; clePem: string }

/** Autorité racine de l'outil (10 ans), clé privée PEM chiffrée (AES-256) par `motDePasse`. */
export function genererAutorite(motDePasse: string, maintenant = new Date()): Autorite {
  const { prive, publique } = paireRsa()
  const cert = forge.pki.createCertificate()
  cert.publicKey = publique
  cert.serialNumber = numeroSerie()
  cert.validity.notBefore = new Date(maintenant.getTime() - 60_000)
  cert.validity.notAfter = new Date(maintenant.getTime())
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + VALIDITE_CA_ANS)
  cert.setSubject(attributs(NOM_AUTORITE))
  cert.setIssuer(attributs(NOM_AUTORITE))
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ])
  cert.sign(prive, forge.md.sha256.create())
  return { certificatPem: forge.pki.certificateToPem(cert), clePem: forge.pki.encryptRsaPrivateKey(prive, motDePasse, { algorithm: 'aes256' }) }
}

export type CleScellement = { keyId: string; p12: Buffer; certificatPem: string; empreinte: string }

/** Ouvre la clé privée de l'autorité (PEM chiffré) ; lève si le mot de passe est faux. */
export function ouvrirAutorite(autorite: Autorite, motDePasse: string): { caCert: forge.pki.Certificate; caCle: forge.pki.rsa.PrivateKey } {
  const caCert = forge.pki.certificateFromPem(autorite.certificatPem)
  const caCle = forge.pki.decryptRsaPrivateKey(autorite.clePem, motDePasse)
  if (!caCle) throw new Error('Mot de passe de l’autorité incorrect.')
  return { caCert, caCle }
}

/**
 * Clé « sign-AAAA-NN » (scellement) ou « journal-AAAA-NN » (journal) signée par l'autorité,
 * exportée en PKCS#12 (clé + certificat + CA). L'usage, déduit de l'identifiant, est inscrit dans le certificat (nsComment).
 */
export function genererCleScellement(autorite: Autorite, motDePasse: string, keyId: string, maintenant = new Date()): CleScellement {
  const usage = usageDeCle(keyId)
  if (!usage) throw new Error(`Identifiant de clé inattendu : ${keyId} (attendu sign-AAAA-NN ou journal-AAAA-NN).`)
  const { caCert, caCle } = ouvrirAutorite(autorite, motDePasse)
  const { prive, publique } = paireRsa()
  const cert = forge.pki.createCertificate()
  cert.publicKey = publique
  cert.serialNumber = numeroSerie()
  cert.validity.notBefore = new Date(maintenant.getTime() - 60_000)
  cert.validity.notAfter = new Date(maintenant.getTime())
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + VALIDITE_SCELLEMENT_ANS)
  cert.setSubject(attributs(keyId))
  cert.setIssuer(caCert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true },
    { name: 'extKeyUsage', emailProtection: true },
    { name: 'subjectKeyIdentifier' },
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign (ASCII de préférence)
    { name: 'nsComment', comment: `${MARQUE.nomSign} - usage : ${LIBELLE_USAGE[usage]}`.slice(0, 128) }, // ASCII, 128 caractères max (node-forge)
  ])
  cert.sign(caCle, forge.md.sha256.create())
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(prive, [cert, caCert], motDePasse, { algorithm: '3des', friendlyName: keyId })
  const p12 = Buffer.from(forge.asn1.toDer(p12Asn1).getBytes(), 'binary')
  const certificatPem = forge.pki.certificateToPem(cert)
  return { keyId, p12, certificatPem, empreinte: empreinteCertificat(certificatPem) }
}

export const identifiantCle = (annee: number, numero: number, usage: UsageCle = 'scellement'): string => `${PREFIXE_CLE[usage]}${annee}-${String(numero).padStart(2, '0')}`
export const identifiantCleJournal = (annee: number, numero: number): string => identifiantCle(annee, numero, 'journal')

/** Lit l'autorité du dossier des clés, ou null si elle n'existe pas encore. */
export async function lireAutorite(dossier: string): Promise<Autorite | null> {
  try {
    return { certificatPem: await readFile(join(dossier, FICHIER_CA_CERT), 'utf8'), clePem: await readFile(join(dossier, FICHIER_CA_CLE), 'utf8') }
  } catch {
    return null
  }
}

/** Écrit l'autorité (droits 600, dossier 700). */
export async function ecrireAutorite(dossier: string, a: Autorite): Promise<void> {
  await mkdir(dossier, { recursive: true, mode: 0o700 })
  await writeFile(join(dossier, FICHIER_CA_CERT), a.certificatPem, { mode: 0o600 })
  await writeFile(join(dossier, FICHIER_CA_CLE), a.clePem, { mode: 0o600, flag: 'wx' })
  await chmod(join(dossier, FICHIER_CA_CLE), 0o600)
}

/** Écrit le PKCS#12 (droits 600, jamais écrasé) et enregistre le certificat public dans cles_signature. */
export async function installerCleScellement(ex: Executeur, dossier: string, cle: CleScellement): Promise<void> {
  await mkdir(dossier, { recursive: true, mode: 0o700 })
  await writeFile(cheminP12(dossier, cle.keyId), cle.p12, { mode: 0o600, flag: 'wx' })
  await chmod(cheminP12(dossier, cle.keyId), 0o600)
  await ex.insert(clesSignature).values({ id: cle.keyId, certificatPem: cle.certificatPem, empreinte: cle.empreinte, algorithme: ALGORITHME_CLE, actif: true })
}

/** Alias : même installation pour une clé journal. */
export const installerCle = installerCleScellement

/**
 * Prépare une autorité et une clé complète dans `dossier` (tests, et scripts/generer-ca.ts) : `keyId` sign-… ou
 * journal-…. Renvoie la clé installée (déjà enregistrée dans cles_signature, active).
 */
export async function preparerCles(ex: Executeur, dossier: string, motDePasse: string, keyId: string, maintenant = new Date()): Promise<CleScellement> {
  let autorite = await lireAutorite(dossier)
  if (!autorite) {
    autorite = genererAutorite(motDePasse, maintenant)
    await ecrireAutorite(dossier, autorite)
  }
  const cle = genererCleScellement(autorite, motDePasse, keyId, maintenant)
  await installerCleScellement(ex, dossier, cle)
  return cle
}

/** Clé journal « journal-AAAA-NN » (même année et numéro qu'une clé de scellement donnée, ou explicite). */
export function preparerCleJournal(ex: Executeur, dossier: string, motDePasse: string, keyId: string, maintenant = new Date()): Promise<CleScellement> {
  const id = keyId.startsWith(PREFIXE_CLE.scellement) ? PREFIXE_CLE.journal + keyId.slice(PREFIXE_CLE.scellement.length) : keyId
  return preparerCles(ex, dossier, motDePasse, id, maintenant)
}
