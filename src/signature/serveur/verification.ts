/**
 * Vérification d'un PDF (page /verifier) SANS réseau : signature PAdES (CMS détaché) relue avec node-forge
 * (ASN.1) et node:crypto, certificat comparé aux clés de l'outil (table cles_signature ou certificats fournis),
 * empreinte sha256 recalculée et comparée à hashSigned d'une enveloppe connue. Jamais « valide » sans vérification réelle.
 */
import { createHash, verify, X509Certificate } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { extractSignature } from '@signpdf/utils'
import forge from 'node-forge'
import { clesSignature, enveloppes } from '@/schema'
import { empreinteCertificat } from '@/signature/serveur/cles'
import type { Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

export type ResultatVerification = {
  /** Signé par une clé connue de l'outil (ou un certificat personnel délivré par son autorité) ET signature cryptographique valide. */
  signeParMarque: boolean
  /** Certificat personnel à usage unique d'un signataire, émis par l'autorité de l'outil. */
  certificatPersonnel?: { sujet: string; empreinte: string; valideJusquAu: string }
  /** Signature valide sur le contenu ET aucune modification après la signature. */
  integre: boolean
  keyId?: string
  preuveId?: string
  signeLe?: string // ISO 8601
  details: string[]
}

export type OptionsVerification = {
  base?: Executeur
  /** Certificats de l'outil (PEM) acceptés, en plus de ceux de la base. */
  certificatsPem?: string[]
  /** Autorité(s) de l'outil (PEM) : un certificat émis par l'une d'elles (certificat personnel de signataire) est reconnu. */
  autoritesPem?: string[]
}

type Asn1 = forge.asn1.Asn1
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4'
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5'
const OID_SHA256 = '2.16.840.1.101.3.4.2.1'

const enfants = (a: Asn1): Asn1[] => (Array.isArray(a.value) ? (a.value as Asn1[]) : [])
const octets = (a: Asn1): Buffer => Buffer.from(typeof a.value === 'string' ? a.value : '', 'binary')

type SignatureLue = { certificats: X509Certificate[]; signataire: X509Certificate | null; attributsDer: Buffer; messageDigest: Buffer | null; signeLe: Date | null; signature: Buffer; digestSha256: boolean }

/** Lit le CMS SignedData : certificats, attributs signés (ré-encodés en SET), messageDigest, signingTime, signature. */
function lireCms(der: Buffer): SignatureLue {
  const contentInfo = forge.asn1.fromDer(forge.util.createBuffer(der.toString('binary')))
  const signedData = enfants(enfants(contentInfo)[1]!)[0]!
  const parties = enfants(signedData)
  const certificats: X509Certificate[] = []
  let signerInfos: Asn1 | null = null
  for (const p of parties.slice(3)) {
    if (p.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && p.type === 0) {
      for (const c of enfants(p)) certificats.push(new X509Certificate(Buffer.from(forge.asn1.toDer(c).getBytes(), 'binary')))
    } else if (p.tagClass === forge.asn1.Class.UNIVERSAL && p.type === forge.asn1.Type.SET) signerInfos = p
  }
  const signerInfo = signerInfos ? enfants(signerInfos)[0] : undefined
  if (!signerInfo) throw new Error('SignerInfo absent')
  const champs = enfants(signerInfo)
  const [, issuerAndSerial, digestAlg] = champs
  const digestSha256 = forge.asn1.derToOid(enfants(digestAlg!)[0]!.value as string) === OID_SHA256
  const attrs = champs.find((c) => c.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && c.type === 0)
  if (!attrs) throw new Error('Attributs signés absents')
  const attributsDer = Buffer.from(forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, enfants(attrs))).getBytes(), 'binary')
  let messageDigest: Buffer | null = null
  let signeLe: Date | null = null
  for (const attr of enfants(attrs)) {
    const [oid, valeurs] = enfants(attr)
    const type = forge.asn1.derToOid(oid!.value as string)
    const v = enfants(valeurs!)[0]
    if (!v) continue
    if (type === OID_MESSAGE_DIGEST) messageDigest = octets(v)
    if (type === OID_SIGNING_TIME) signeLe = v.type === forge.asn1.Type.UTCTIME ? forge.asn1.utcTimeToDate(v.value as string) : forge.asn1.generalizedTimeToDate(v.value as string)
  }
  const signature = octets(champs[champs.length - 1]!)
  // Certificat du signataire : émetteur + numéro de série de SignerInfo.
  const [issuer, serial] = enfants(issuerAndSerial!)
  const serieHex = Buffer.from(serial!.value as string, 'binary').toString('hex').replace(/^0+/, '').toUpperCase()
  const issuerDer = Buffer.from(forge.asn1.toDer(issuer!).getBytes(), 'binary')
  const signataire =
    certificats.find((c) => c.serialNumber.replace(/^0+/, '').toUpperCase() === serieHex && Buffer.from(forge.asn1.toDer(forge.pki.distinguishedNameToAsn1(forge.pki.certificateFromPem(c.toString()).issuer)).getBytes(), 'binary').equals(issuerDer)) ??
    certificats.find((c) => c.serialNumber.replace(/^0+/, '').toUpperCase() === serieHex) ??
    null
  return { certificats, signataire, attributsDer, messageDigest, signeLe, signature, digestSha256 }
}

/** Vérifie un PDF : { signeParMarque, integre, keyId?, preuveId?, signeLe?, details }. */
export async function verifierPdf(octetsPdf: Buffer | Uint8Array, options: OptionsVerification = {}): Promise<ResultatVerification> {
  const pdf = Buffer.isBuffer(octetsPdf) ? octetsPdf : Buffer.from(octetsPdf)
  const details: string[] = []
  const resultat: ResultatVerification = { signeParMarque: false, integre: false, details }
  if (!pdf.subarray(0, 1024).includes('%PDF-')) {
    details.push('Ce fichier n’est pas un PDF.')
    return resultat
  }
  const hash = createHash('sha256').update(pdf).digest('hex')
  if (options.base) {
    const [env] = await options.base.select({ preuveId: enveloppes.preuveId, cleId: enveloppes.cleId }).from(enveloppes).where(eq(enveloppes.hashSigned, hash)).limit(1)
    if (env?.preuveId) {
      resultat.preuveId = env.preuveId
      details.push(`Empreinte SHA-256 identique à celle du dossier de preuve ${env.preuveId}.`)
    } else details.push('Empreinte SHA-256 inconnue des dossiers de preuve (fichier modifié, ou signé ailleurs).')
  }

  let extrait: { ByteRange: number[]; signature: string; signedData: Buffer }
  try {
    extrait = extractSignature(pdf) as typeof extrait
  } catch {
    details.push('Aucune signature électronique trouvée dans ce PDF.')
    return resultat
  }
  const [debut, l1, debut2, l2] = extrait.ByteRange as [number, number, number, number]
  const couvreTout = debut === 0 && debut2 + l2 === pdf.byteLength && debut2 > l1
  if (!couvreTout) details.push('Le fichier a été modifié ou complété après la signature (la signature ne couvre pas tout le document).')

  let cms: SignatureLue
  try {
    cms = lireCms(Buffer.from(extrait.signature, 'binary'))
  } catch {
    details.push('Signature illisible (format CMS inattendu).')
    return resultat
  }
  if (!cms.signataire) {
    details.push('Certificat du signataire absent de la signature.')
    return resultat
  }
  if (!cms.digestSha256) details.push('Algorithme d’empreinte différent de SHA-256.')

  // Intégrité : empreinte du contenu signé = messageDigest, et signature RSA des attributs valide.
  const digest = createHash('sha256').update(extrait.signedData).digest()
  const digestOk = !!cms.messageDigest && cms.messageDigest.equals(digest)
  let signatureOk = false
  try {
    signatureOk = verify('sha256', cms.attributsDer, cms.signataire.publicKey, cms.signature)
  } catch (e) {
    details.push(`Vérification impossible : ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!digestOk) details.push('Le contenu signé ne correspond plus à l’empreinte scellée : document altéré.')
  if (!signatureOk) details.push('Signature cryptographique invalide.')
  resultat.integre = digestOk && signatureOk && couvreTout
  if (resultat.integre) details.push('Contenu intact depuis la signature.')
  if (cms.signeLe) resultat.signeLe = cms.signeLe.toISOString()

  // Clé de l'outil : empreinte du certificat du signataire comparée aux clés connues (base et/ou certificats fournis).
  const empreinte = createHash('sha256').update(cms.signataire.raw).digest('hex')
  const connues = new Map<string, string>()
  for (const pem of options.certificatsPem ?? []) connues.set(empreinteCertificat(pem), new X509Certificate(pem).subject.replace(/^.*CN=([^\n,]+).*$/s, '$1'))
  if (options.base) {
    for (const c of await options.base.select({ id: clesSignature.id, empreinte: clesSignature.empreinte }).from(clesSignature)) connues.set(c.empreinte, c.id)
  }
  const keyId = connues.get(empreinte)
  if (keyId) {
    resultat.keyId = keyId
    resultat.signeParMarque = digestOk && signatureOk
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign (messages ci-dessous)
    details.push(resultat.signeParMarque ? `Signé avec la clé ${MARQUE.nomSign} ${keyId}.` : `Certificat ${MARQUE.nomSign} ${keyId} présent, mais la signature n’est pas valide.`)
  } else {
    const autorite = (options.autoritesPem ?? []).map((pem) => new X509Certificate(pem)).find((ca) => emisPar(cms.signataire!, ca))
    if (autorite) {
      const sujet = cms.signataire.subject.replace(/\n/g, ', ')
      resultat.certificatPersonnel = { sujet, empreinte, valideJusquAu: new Date(cms.signataire.validTo).toISOString() }
      resultat.signeParMarque = digestOk && signatureOk
      details.push(resultat.signeParMarque ? `Signé avec un certificat personnel délivré par ${MARQUE.nomSign} (${sujet}).` : `Certificat personnel ${MARQUE.nomSign} présent (${sujet}), mais la signature n’est pas valide.`)
    } else details.push(`Certificat du signataire inconnu de ${MARQUE.nomSign} (${cms.signataire.subject.replace(/\n/g, ', ')}).`)
  }
  return resultat
}

/** Le certificat a-t-il été émis (et signé) par cette autorité ? */
export function emisPar(certificat: X509Certificate, autorite: X509Certificate): boolean {
  try {
    return certificat.checkIssued(autorite) && certificat.verify(autorite.publicKey)
  } catch {
    return false
  }
}
