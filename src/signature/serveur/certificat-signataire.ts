/**
 * Certificat PERSONNEL à usage unique d'un signataire : émis par l'autorité de l'outil de signature (SIGN_DIR) au
 * moment de la signature, CN = nom du signataire, adresse e-mail, validité 1 h, usage inscrit dans le certificat
 * (« signature du document <enveloppe> »). La clé privée (RSA 3072, CSPRNG node:crypto) est générée à la volée, sert à
 * signer le PDF du signataire (PAdES, @signpdf) puis est DÉTRUITE : elle n'est jamais écrite ni en base ni sur disque.
 * Seul le certificat public (PEM, empreinte) est conservé (table signataires, dossier de preuve).
 * Mention du dossier de preuve : « Certificat personnel délivré par <nom de l'outil> après identification par e-mail et code
 * à usage unique ». Aucune pièce d'identité. Le mot « qualifiée » n'apparaît jamais.
 */
import { createHash, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import forge from 'node-forge'
import { signataires } from '@/schema'
import { attributs, lireAutorite, numeroSerie, ouvrirAutorite, paireRsa, type Autorite } from '@/signature/serveur/ca'
import { dossierCles, empreinteCertificat } from '@/signature/serveur/cles'
import { journaliser, type OptionsJournal } from '@/signature/serveur/journal'
import { compterPages, scellerPades, type ParametresScellement } from '@/signature/serveur/pdf'
import { lireFichier, stockerFichier } from '@/branchements/documents-crm'
import type { Contexte, Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

export const VALIDITE_CERTIFICAT_SIGNATAIRE_MS = 3_600_000
// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const MENTION_CERTIFICAT_PERSONNEL = `Certificat personnel délivré par ${MARQUE.nomSign} après identification par e-mail et code à usage unique`

export type DemandeCertificatSignataire = { signataireId: string; nom: string; email: string; enveloppeId: string }

export type OptionsCertificatSignataire = {
  /** Autorité de l'outil (sinon lue dans SIGN_DIR) et son mot de passe (sinon SIGN_P12_PASSWORD). */
  autorite?: Autorite
  motDePasse?: string
  source?: Record<string, string | undefined>
  maintenant?: number
}

/** Certificat délivré. `p12` et `motDePasseP12` : matériel éphémère pour @signpdf ; `detruire()` l'efface (usage unique). */
export type CertificatSignataire = {
  signataireId: string
  enveloppeId: string
  sujet: string
  certificatPem: string
  empreinte: string
  delivreLe: string
  valideJusquAu: string
  usage: string
  /** PKCS#12 éphémère (clé privée + certificat + autorité), vidé par detruire(). */
  p12: Buffer
  motDePasseP12: string
  utilise: boolean
  detruit: boolean
  detruire(): void
}

export class CertificatSignataireInutilisable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CertificatSignataireInutilisable'
  }
}

// ✏️ À REMPLACER : organisation (O) des certificats = MARQUE.nom (src/marque.ts), ex. Exemple
const sujetDe = (nom: string, email: string) => `CN=${nom}, emailAddress=${email}, O=${MARQUE.nom}, C=FR`

/**
 * Délivre un certificat personnel à usage unique (X.509 signé par l'autorité de l'outil). Pur vis-à-vis de la base :
 * voir delivrerEtJournaliser pour l'enregistrement et le journal.
 */
export async function delivrerCertificatSignataire(demande: DemandeCertificatSignataire, options: OptionsCertificatSignataire = {}): Promise<CertificatSignataire> {
  const source = options.source ?? process.env
  const motDePasse = options.motDePasse ?? source.SIGN_P12_PASSWORD ?? ''
  const autorite = options.autorite ?? (await lireAutorite(dossierCles(source)))
  if (!autorite) throw new CertificatSignataireInutilisable(`Autorité ${MARQUE.nomSign} introuvable : lancer scripts/generer-ca.ts.`)
  const nom = demande.nom.trim().slice(0, 120)
  const email = demande.email.trim().slice(0, 254)
  if (!nom || !email) throw new CertificatSignataireInutilisable('Nom et adresse e-mail du signataire requis.')
  const { caCert, caCle } = ouvrirAutorite(autorite, motDePasse)
  const maintenant = options.maintenant ?? Date.now()
  const { prive, publique } = paireRsa()
  const usage = `signature du document ${demande.enveloppeId}`
  const cert = forge.pki.createCertificate()
  cert.publicKey = publique
  cert.serialNumber = numeroSerie()
  cert.validity.notBefore = new Date(maintenant - 60_000)
  cert.validity.notAfter = new Date(maintenant + VALIDITE_CERTIFICAT_SIGNATAIRE_MS)
  cert.setSubject(attributs(nom, [{ name: 'emailAddress', value: email }]))
  cert.setIssuer(caCert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true },
    { name: 'extKeyUsage', emailProtection: true },
    { name: 'subjectAltName', altNames: [{ type: 1, value: email }] },
    { name: 'subjectKeyIdentifier' },
    // ASCII et 128 caractères max (node-forge) ; le signataire est identifié par le journal et la table signataires.
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
    { name: 'nsComment', comment: `${MARQUE.nomSign} - certificat personnel a usage unique - usage : ${usage}`.slice(0, 128) },
  ])
  cert.sign(caCle, forge.md.sha256.create())
  const motDePasseP12 = randomBytes(24).toString('base64url')
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(prive, [cert, caCert], motDePasseP12, { algorithm: '3des', friendlyName: nom })
  const p12 = Buffer.from(forge.asn1.toDer(p12Asn1).getBytes(), 'binary')
  const certificatPem = forge.pki.certificateToPem(cert)
  const c: CertificatSignataire = {
    signataireId: demande.signataireId,
    enveloppeId: demande.enveloppeId,
    sujet: sujetDe(nom, email),
    certificatPem,
    empreinte: empreinteCertificat(certificatPem),
    delivreLe: new Date(maintenant).toISOString(),
    valideJusquAu: cert.validity.notAfter.toISOString(),
    usage,
    p12,
    motDePasseP12,
    utilise: false,
    detruit: false,
    detruire() {
      c.p12.fill(0)
      c.p12 = Buffer.alloc(0)
      c.motDePasseP12 = ''
      c.detruit = true
    },
  }
  return c
}

export type ParametresSignatureSignataire = Omit<ParametresScellement, 'nom' | 'raison'> & { nom?: string; raison?: string }

/**
 * Signe le PDF avec le certificat personnel (PAdES, CMS détaché, SHA-256), UNE seule fois, puis détruit la clé.
 * Lève si le certificat a déjà servi ou est détruit.
 */
export async function signerAvecSignataire(pdf: Uint8Array, certificat: CertificatSignataire, p: ParametresSignatureSignataire): Promise<Buffer> {
  if (certificat.detruit) throw new CertificatSignataireInutilisable('Certificat personnel déjà détruit : usage unique.')
  if (certificat.utilise) throw new CertificatSignataireInutilisable('Certificat personnel déjà utilisé : usage unique.')
  certificat.utilise = true
  try {
    const nom = p.nom ?? certificat.sujet.replace(/^CN=([^,]+).*$/, '$1')
    return await scellerPades(pdf, { p12: certificat.p12, motDePasse: certificat.motDePasseP12 }, { ...p, nom, raison: p.raison ?? `Signature électronique de ${nom} · ${MARQUE.nomSign}` }) // ✏️ MARQUE.nomSign (src/marque.ts)
  } finally {
    certificat.detruire()
  }
}

export type DemandeSignatureSignataire = {
  enveloppeId: string
  signataireId: string
  nom: string
  email: string
  /** PDF à signer (octets) ou empreinte d'un fichier du stockage (champs du signataire déjà incrustés par l'appelant). */
  pdf: Uint8Array | { fichierSha: string }
  contexte?: Contexte
  origine?: 'ordinateur' | 'telephone'
  nomFichier?: string
  lieu?: string
}

export type ResultatSignatureSignataire = {
  fichierSha: string
  hashSignature: string
  certificat: Pick<CertificatSignataire, 'sujet' | 'certificatPem' | 'empreinte' | 'delivreLe' | 'valideJusquAu' | 'usage'>
}

/**
 * Parcours complet pour UN signataire (appelé par signataires.ts après le code validé et le dessin accepté, dans sa
 * transaction) : certificat personnel → journal 'certificat_signataire' → PDF signé PAdES (clé éphémère détruite)
 * → fichier immuable → journal 'signature_signataire' → colonnes certificatPem / certificatEmpreinte / hashSignature
 * du signataire. Le sceau de l'outil (scellement.ts) vient après le dernier signataire.
 */
export async function signerDocumentSignataire(ex: Executeur, dossier: string, d: DemandeSignatureSignataire, options: OptionsCertificatSignataire & OptionsJournal = {}): Promise<ResultatSignatureSignataire> {
  const maintenant = options.maintenant ?? Date.now()
  const octets = d.pdf instanceof Uint8Array ? d.pdf : await lireFichier(dossier, d.pdf.fichierSha)
  if (!octets) throw new CertificatSignataireInutilisable('PDF à signer introuvable dans le stockage.')
  const certificat = await delivrerCertificatSignataire({ signataireId: d.signataireId, nom: d.nom, email: d.email, enveloppeId: d.enveloppeId }, { ...options, maintenant })
  const commun = { contexte: d.contexte, signataireId: d.signataireId, origine: d.origine }
  await journaliser(ex, d.enveloppeId, { type: 'certificat_signataire', ...commun, details: { sujet: certificat.sujet, empreinte: certificat.empreinte, valideJusquAu: certificat.valideJusquAu, usage: certificat.usage, mention: MENTION_CERTIFICAT_PERSONNEL } }, maintenant, options)
  let signe: Buffer
  try {
    signe = await signerAvecSignataire(octets, certificat, { signingTime: new Date(maintenant), contact: d.email, lieu: d.lieu ?? 'France' })
  } finally {
    certificat.detruire()
  }
  const hashSignature = createHash('sha256').update(signe).digest('hex')
  const nom = d.nomFichier ?? `signature-${d.signataireId}.pdf`
  const fichierSha = await stockerFichier(ex, dossier, signe, nom, 'application/pdf', await compterPages(signe), { immuable: true })
  await journaliser(ex, d.enveloppeId, { type: 'signature_signataire', ...commun, details: { hashSignature, certificat: certificat.empreinte, alg: 'PAdES · RSA PKCS#1 v1.5 · SHA-256', fichier: nom } }, maintenant + 1, options)
  await ex.update(signataires).set({ certificatPem: certificat.certificatPem, certificatEmpreinte: certificat.empreinte, hashSignature }).where(eq(signataires.id, d.signataireId))
  return { fichierSha, hashSignature, certificat: { sujet: certificat.sujet, certificatPem: certificat.certificatPem, empreinte: certificat.empreinte, delivreLe: certificat.delivreLe, valideJusquAu: certificat.valideJusquAu, usage: certificat.usage } }
}
