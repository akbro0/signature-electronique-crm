/**
 * Certificat personnel à usage unique : émis par l'autorité de l'outil, CN = nom, e-mail, 1 h, usage inscrit ;
 * PDF signé PAdES vérifiable par l'autorité (verifierPdf) ; clé privée jamais stockée et détruite après usage ;
 * parcours complet en base (journal, colonnes du signataire, fichier immuable).
 */
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq, like } from 'drizzle-orm'
import forge from 'node-forge'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { enveloppes, fichiers, signataires } from '@/schema'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { genererAutorite } from '@/signature/serveur/ca'
import { CertificatSignataireInutilisable, delivrerCertificatSignataire, MENTION_CERTIFICAT_PERSONNEL, signerAvecSignataire, signerDocumentSignataire, VALIDITE_CERTIFICAT_SIGNATAIRE_MS } from '@/signature/serveur/certificat-signataire'
import { stockerFichier } from '@/branchements/documents-crm'
import { creerEnveloppe } from '@/signature/serveur/enveloppes'
import { lireJournalComplet, supprimerJournal, verifierChaineSignee } from '@/signature/serveur/journal'
import { preparerClesDeTest, type ClesDeTest } from '@/signature/serveur/test-cles'
import { emisPar, verifierPdf } from '@/signature/serveur/verification'
import { MARQUE } from '@/marque'

const disponible = await baseTestDisponible()
const { pool, base } = ouvrirBaseTest()
const P = `certsig-${Date.now().toString(36)}-`
const T0 = Date.UTC(2026, 10, 5, 9, 0, 0)
const MDP = 'autorite-de-test-123456'
let cles: ClesDeTest | null = null
let dossier = ''

async function pdfDeTest(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([595, 842]).drawText('Document de test', { x: 40, y: 790, size: 18, font })
  return Buffer.from(await doc.save())
}

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'certsig-'))
  if (disponible) cles = await preparerClesDeTest(base)
}, 30_000)
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    await supprimerJournal(base, ids)
    for (const id of ids) {
      await base.delete(signataires).where(eq(signataires.enveloppeId, id))
      await base.delete(enveloppes).where(eq(enveloppes.id, id))
    }
    await base.delete(fichiers).where(like(fichiers.nom, `${P}%`))
    await cles?.nettoyer()
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
}, 30_000)

describe('certificat personnel (autorité en mémoire)', () => {
  const autorite = genererAutorite(MDP, new Date(T0))

  it('CN = nom, e-mail, 1 h, usage inscrit, émis par l’autorité de l’outil ; aucune clé privée exposée', async () => {
    const c = await delivrerCertificatSignataire({ signataireId: 's-1', nom: 'Marie Durand', email: 'marie@example.test', enveloppeId: 'env-42' }, { autorite, motDePasse: MDP, maintenant: T0 })
    const x = new X509Certificate(c.certificatPem)
    expect(x.subject).toContain('CN=Marie Durand')
    expect(x.subject).toContain('emailAddress=marie@example.test')
    expect(new Date(x.validTo).getTime() - T0).toBe(VALIDITE_CERTIFICAT_SIGNATAIRE_MS)
    expect(c.valideJusquAu).toBe(new Date(T0 + VALIDITE_CERTIFICAT_SIGNATAIRE_MS).toISOString())
    expect(emisPar(x, new X509Certificate(autorite.certificatPem))).toBe(true)
    const ext = forge.pki.certificateFromPem(c.certificatPem).getExtension('nsComment') as { value?: string } | null
    expect(ext?.value ? String(forge.asn1.fromDer(ext.value).value) : '').toContain('usage : signature du document env-42')
    expect(c.usage).toBe('signature du document env-42')
    expect(c.sujet).toBe(`CN=Marie Durand, emailAddress=marie@example.test, O=${MARQUE.nom}, C=FR`)
    expect(MENTION_CERTIFICAT_PERSONNEL).not.toMatch(/qualifi/i)
    // Rien de ce qui est conservé ne contient la clé privée.
    expect(JSON.stringify({ sujet: c.sujet, certificatPem: c.certificatPem, empreinte: c.empreinte })).not.toContain('PRIVATE KEY')
    expect(c.p12.byteLength).toBeGreaterThan(0)
    c.detruire()
    expect(c.detruit).toBe(true)
    expect(c.p12.byteLength).toBe(0)
    expect(c.motDePasseP12).toBe('')
  }, 30_000)

  it('signe un PDF (PAdES) vérifiable par l’autorité, puis le certificat est à usage unique et détruit', async () => {
    const c = await delivrerCertificatSignataire({ signataireId: 's-2', nom: 'Paul Martin', email: 'paul@example.test', enveloppeId: 'env-43' }, { autorite, motDePasse: MDP, maintenant: T0 })
    const signe = await signerAvecSignataire(await pdfDeTest(), c, { signingTime: new Date(T0), contact: 'paul@example.test', lieu: 'France' })
    expect(c.utilise).toBe(true)
    expect(c.detruit).toBe(true)
    const v = await verifierPdf(signe, { autoritesPem: [autorite.certificatPem] })
    expect(v.integre).toBe(true)
    expect(v.signeParMarque).toBe(true)
    expect(v.certificatPersonnel?.sujet).toContain('CN=Paul Martin')
    expect(v.details.join(' ')).toContain(`certificat personnel délivré par ${MARQUE.nomSign}`)
    // Sans l'autorité : signature valide mais signataire inconnu de l'outil.
    const sans = await verifierPdf(signe)
    expect(sans.integre).toBe(true)
    expect(sans.signeParMarque).toBe(false)
    // Une autre autorité ne reconnaît pas ce certificat.
    const autre = genererAutorite(MDP, new Date(T0))
    expect((await verifierPdf(signe, { autoritesPem: [autre.certificatPem] })).signeParMarque).toBe(false)
    // Octet modifié : document altéré.
    const altere = Buffer.from(signe)
    altere[200] = altere[200]! ^ 0x01
    expect((await verifierPdf(altere, { autoritesPem: [autorite.certificatPem] })).integre).toBe(false)
    // Usage unique.
    await expect(signerAvecSignataire(await pdfDeTest(), c, { signingTime: new Date(T0), contact: '', lieu: 'France' })).rejects.toBeInstanceOf(CertificatSignataireInutilisable)
  }, 30_000)
})

describe.skipIf(!disponible)('parcours complet d’un signataire (base de test)', () => {
  it('journal certificat_signataire + signature_signataire signés, colonnes du signataire, fichier immuable, PDF vérifiable', async () => {
    const pdf = await pdfDeTest()
    const sha = await stockerFichier(base, dossier, pdf, `${P}orig.pdf`, 'application/pdf', 1)
    const env = await creerEnveloppe(base, dossier, { documentId: `${P}doc`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean@example.test' }, champs: [], message: '', fichierOrigSha: sha }, T0)
    const signataireId = `${P}sig`
    await base.insert(signataires).values({ id: signataireId, enveloppeId: env.enveloppeId, type: 'particulier', prenom: 'Jean', nom: 'Test', email: 'jean@example.test', obligatoire: true, statut: 'ouvert', jetonHash: 'x'.repeat(64), expireLe: new Date(T0 + 86_400_000) })
    const r = await signerDocumentSignataire(
      base,
      dossier,
      { enveloppeId: env.enveloppeId, signataireId, nom: 'Jean Test', email: 'jean@example.test', pdf: { fichierSha: sha }, contexte: { ip: '203.0.113.5', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile Safari/604.1' }, origine: 'telephone', nomFichier: `${P}signe.pdf` },
      { autorite: cles!.autorite, motDePasse: cles!.motDePasse, maintenant: T0 + 5000 },
    )
    expect(r.hashSignature).toMatch(/^[0-9a-f]{64}$/)
    const [f] = await base.select().from(fichiers).where(eq(fichiers.sha256, r.fichierSha))
    expect(f!.versions).toContain('immuable')
    expect(r.fichierSha).toBe(r.hashSignature)
    const journal = await lireJournalComplet(base, env.enveloppeId)
    const types = journal.map((e) => e.type)
    expect(types).toEqual(['envoi', 'certificat_signataire', 'signature_signataire'])
    expect(journal[1]!.signataireId).toBe(signataireId)
    expect(journal[1]!.origine).toBe('telephone')
    expect(journal[1]!.details?.mention).toBe(MENTION_CERTIFICAT_PERSONNEL)
    expect(journal[2]!.details?.hashSignature).toBe(r.hashSignature)
    expect(journal.every((e) => e.signatureJournal && e.cleJournalId === cles!.keyIdJournal)).toBe(true)
    expect((await verifierChaineSignee(base, env.enveloppeId)).ok).toBe(true)
    const [s] = await base.select().from(signataires).where(eq(signataires.id, signataireId))
    expect(s!.certificatPem).toContain('BEGIN CERTIFICATE')
    expect(s!.certificatPem).not.toContain('PRIVATE')
    expect(s!.certificatEmpreinte).toBe(r.certificat.empreinte)
    expect(s!.hashSignature).toBe(r.hashSignature)
    const { readFile } = await import('node:fs/promises')
    const { cheminFichier } = await import('@/branchements/stockage')
    const signe = await readFile(cheminFichier(dossier, r.fichierSha))
    expect(createHash('sha256').update(signe).digest('hex')).toBe(r.hashSignature)
    const v = await verifierPdf(signe, { base, autoritesPem: [cles!.autorite.certificatPem] })
    expect(v.integre && v.signeParMarque).toBe(true)
    expect(v.certificatPersonnel?.empreinte).toBe(r.certificat.empreinte)
  }, 30_000)
})
