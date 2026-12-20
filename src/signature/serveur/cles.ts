/**
 * Clés de l'outil de signature : lecture des PKCS#12 (SIGN_DIR, protégés par SIGN_P12_PASSWORD), sceau du
 * dossier de preuve (RSA-PSS · SHA-256 sur hashSigned, node:crypto), signature des entrées du journal et vérifications.
 * SÉPARATION DES USAGES : la table cles_signature est figée (pas de colonne « usage ») ; l'usage est donc
 * encodé dans l'identifiant : « sign-AAAA-NN » = scellement des PDF et sceau de preuve, « journal-AAAA-NN » =
 * signature des entrées du journal et des ancrages. Les certificats publics restent en base après révocation
 * (actif = false, revoqueLe) : les anciens documents et journaux restent vérifiables.
 * Sans « server-only » : utilisé par le worker, les routes et les scripts (variables passées en paramètre).
 */
import { constants, createHash, createPrivateKey, sign, verify, X509Certificate, type KeyObject } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { and, desc, eq, like } from 'drizzle-orm'
import forge from 'node-forge'
import { clesSignature } from '@/schema'
import type { DossierPreuve } from '@/signature/contrat'
import type { Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

/** Algorithme affiché dans le dossier de preuve (sceau de hashSigned). La signature PAdES du PDF est en RSA PKCS#1 v1.5 · SHA-256. */
export const ALG_PREUVE: DossierPreuve['alg'] = 'RSA-PSS-3072 · SHA-256'
export const ALGORITHME_CLE = 'RSA-3072 · PAdES PKCS#1 v1.5 SHA-256 · sceau RSA-PSS SHA-256'
// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign (nom commun de l'autorité de certification)
export const NOM_AUTORITE = `Autorité de signature ${MARQUE.nomSign}`
export const FICHIER_CA_CERT = 'ca.crt.pem'
export const FICHIER_CA_CLE = 'ca.key.pem'

/** Usage d'une clé, encodé dans son identifiant. */
export type UsageCle = 'scellement' | 'journal'
export const PREFIXE_CLE: Record<UsageCle, string> = { scellement: 'sign-', journal: 'journal-' }

export function usageDeCle(keyId: string): UsageCle | null {
  if (keyId.startsWith(PREFIXE_CLE.scellement)) return 'scellement'
  if (keyId.startsWith(PREFIXE_CLE.journal)) return 'journal'
  return null
}

export function dossierCles(source: Record<string, string | undefined> = process.env): string {
  const brut = source.SIGN_DIR || join(source.STORAGE_DIR || './storage', '..', 'cles')
  return resolve(process.cwd(), brut)
}

export const cheminP12 = (dossier: string, keyId: string): string => join(dossier, `${keyId}.p12`)

export type Cles = {
  keyId: string
  p12: Buffer
  motDePasse: string
  clePrivee: KeyObject
  certificatPem: string
  /** sha256 (hex) du certificat DER. */
  empreinte: string
}

export class ClesAbsentes extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClesAbsentes'
  }
}

export function empreinteCertificat(certificatPem: string): string {
  return createHash('sha256').update(new X509Certificate(certificatPem).raw).digest('hex')
}

/** Ouvre un PKCS#12 (forge) : clé privée (PEM) et certificat du signataire (PEM). */
export function ouvrirP12(p12: Buffer, motDePasse: string): { clePrivee: KeyObject; certificatPem: string } {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p12.toString('binary')))
  const pkcs12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, motDePasse)
  const OID_CLE = forge.pki.oids.pkcs8ShroudedKeyBag as string
  const OID_CERT = forge.pki.oids.certBag as string
  const cles: forge.pkcs12.Bag[] = pkcs12.getBags({ bagType: OID_CLE })[OID_CLE] ?? []
  const certs: forge.pkcs12.Bag[] = pkcs12.getBags({ bagType: OID_CERT })[OID_CERT] ?? []
  const cle = cles[0]?.key
  if (!cle) throw new ClesAbsentes('PKCS#12 sans clé privée.')
  const n = (cle as forge.pki.rsa.PrivateKey).n
  const cert = certs.map((c) => c.cert).find((c): c is forge.pki.Certificate => !!c && (c.publicKey as forge.pki.rsa.PublicKey).n.compareTo(n) === 0)
  if (!cert) throw new ClesAbsentes('PKCS#12 sans certificat correspondant à la clé privée.')
  return { clePrivee: createPrivateKey(forge.pki.privateKeyToPem(cle)), certificatPem: forge.pki.certificateToPem(cert) }
}

export type OptionsCles = {
  dossier?: string
  motDePasse?: string
  /** Identifiant de clé imposé ; par défaut la clé active la plus récente de cles_signature pour l'usage demandé. */
  keyId?: string
  /** Usage recherché quand keyId n'est pas donné (défaut : scellement). */
  usage?: UsageCle
  source?: Record<string, string | undefined>
}

const cache = new Map<string, Cles>()

/** Charge la clé de scellement active (PKCS#12 sur disque + certificat en base). Lève ClesAbsentes si rien n'est prêt. */
export async function chargerCles(ex: Executeur, options: OptionsCles = {}): Promise<Cles> {
  const source = options.source ?? process.env
  const dossier = options.dossier ?? dossierCles(source)
  const motDePasse = options.motDePasse ?? source.SIGN_P12_PASSWORD ?? ''
  let keyId = options.keyId
  let certificatBase: string | undefined
  if (!keyId) {
    const usage = options.usage ?? 'scellement'
    const [ligne] = await ex
      .select()
      .from(clesSignature)
      .where(and(eq(clesSignature.actif, true), like(clesSignature.id, `${PREFIXE_CLE[usage]}%`)))
      .orderBy(desc(clesSignature.creeLe))
      .limit(1)
    if (!ligne) throw new ClesAbsentes(usage === 'journal' ? 'Aucune clé « journal » active : lancer scripts/generer-ca.ts.' : 'Aucune clé de scellement active : lancer scripts/generer-ca.ts.')
    keyId = ligne.id
    certificatBase = ligne.certificatPem
  } else {
    const [ligne] = await ex.select().from(clesSignature).where(eq(clesSignature.id, keyId)).limit(1)
    certificatBase = ligne?.certificatPem
  }
  const cleCache = `${dossier}\u0000${keyId}`
  const deja = cache.get(cleCache)
  if (deja) return deja
  if (!motDePasse) throw new ClesAbsentes('SIGN_P12_PASSWORD manquant.')
  let p12: Buffer
  try {
    p12 = await readFile(cheminP12(dossier, keyId))
  } catch {
    throw new ClesAbsentes(`Fichier de clé introuvable : ${cheminP12(dossier, keyId)}.`)
  }
  const { clePrivee, certificatPem } = ouvrirP12(p12, motDePasse)
  const empreinte = empreinteCertificat(certificatPem)
  if (certificatBase && empreinteCertificat(certificatBase) !== empreinte) {
    throw new ClesAbsentes(`Le certificat de ${keyId} en base ne correspond pas au fichier PKCS#12.`)
  }
  const cles: Cles = { keyId, p12, motDePasse, clePrivee, certificatPem, empreinte }
  cache.set(cleCache, cles)
  return cles
}

export function oublierClesEnCache(): void {
  cache.clear()
}

/** Clé « journal » active (journal-AAAA-NN) : signe les entrées du journal et les ancrages. */
export function chargerCleJournal(ex: Executeur, options: Omit<OptionsCles, 'usage'> = {}): Promise<Cles> {
  return chargerCles(ex, { ...options, usage: 'journal' })
}

/** Certificat public d'une clé (active ou révoquée) depuis cles_signature ; null si inconnue. */
export async function certificatDeCle(ex: Executeur, keyId: string): Promise<string | null> {
  const [l] = await ex.select({ certificatPem: clesSignature.certificatPem }).from(clesSignature).where(eq(clesSignature.id, keyId)).limit(1)
  return l?.certificatPem ?? null
}

/**
 * Révoque une clé : inactive dès maintenant (plus jamais utilisée pour signer), certificat public conservé pour
 * vérifier les documents et journaux déjà signés. Renvoie false si la clé est inconnue.
 */
export async function revoquerCle(ex: Executeur, keyId: string, maintenant = Date.now()): Promise<boolean> {
  const l = await ex.update(clesSignature).set({ actif: false, revoqueLe: new Date(maintenant) }).where(eq(clesSignature.id, keyId)).returning({ id: clesSignature.id })
  oublierClesEnCache()
  return l.length > 0
}

/** Sceau du dossier de preuve : RSA-PSS · SHA-256 (sel = 32 octets) sur les octets UTF-8 de hashSigned (hex). */
export function sceller(cles: Pick<Cles, 'clePrivee'>, hashSigned: string): string {
  return sign('sha256', Buffer.from(hashSigned, 'utf8'), { key: cles.clePrivee, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }).toString('base64')
}

/** Signature d'une empreinte de journal (hex) par la clé journal : RSA-PSS · SHA-256, même forme que le sceau. */
export const signerJournal = (cles: Pick<Cles, 'clePrivee'>, empreinte: string): string => sceller(cles, empreinte)
export const verifierSignatureJournal = (certificatPem: string, empreinte: string, signature: string): boolean => verifierSceau(certificatPem, empreinte, signature)

export function verifierSceau(certificatPem: string, hashSigned: string, seal: string): boolean {
  try {
    const cle = new X509Certificate(certificatPem).publicKey
    return verify('sha256', Buffer.from(hashSigned, 'utf8'), { key: cle, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(seal, 'base64'))
  } catch {
    return false
  }
}
