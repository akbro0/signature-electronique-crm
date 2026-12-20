/**
 * Scellement complet sur la base de test, avec une autorité de test générée à la volée dans un dossier temporaire
 * et une imprimante simulée (le vrai Chromium est vérifié en e2e) : PDF signé PAdES, preuve, document réécrit,
 * e-mail en file ; verifierPdf accepte le PDF signé et détecte un octet modifié ; jamais deux signatures.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MARQUE_SIGN } from '@/signature/contrat-complet'
import { and, eq, inArray, like, sql } from 'drizzle-orm'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { clesSignature, elements, enveloppes, fichiers, sessionsSignature, codesSignature } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { appliquerOperations } from '@/branchements/moteur-crm'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import type { DossierPreuve } from '@/signature/contrat'
import { identifiantCle, preparerCles } from '@/signature/serveur/ca'
import { chargerCles, oublierClesEnCache, verifierSceau, type Cles } from '@/signature/serveur/cles'
import { stockerFichier } from '@/branchements/documents-crm'
import { creerCode, creerEnveloppe, verifierCode } from '@/signature/serveur/enveloppes'
import { verifierChaine, supprimerJournal } from '@/signature/serveur/journal'
import { signer } from '@/signature/serveur/scellement'
import type { Imprimeur } from '@/signature/serveur/types'
import { verifierPdf } from '@/signature/serveur/verification'

const disponible = await baseTestDisponible()
const P = `scel-${Date.now().toString(36)}-`
const { pool, base } = ouvrirBaseTest()
const MOT_DE_PASSE = 'mot-de-passe-de-test-123'
const KEY_ID = identifiantCle(2026, 90 + Math.floor(Math.random() * 10))
let dossier = ''
let dossierCles = ''
let cles: Cles
let shaOrig = ''
const T0 = Date.UTC(2026, 10, 4, 13, 5, 0)
const ctx = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15' }
let compteur = 0

/** Imprimante simulée : une page A4 avec le texte brut du HTML (sans Chromium). */
const imprimeur: Imprimeur & { html: string[] } = {
  html: [],
  async imprimer(html) {
    this.html.push(html)
    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    page.drawText('Certificat (test)', { x: 40, y: 800, size: 14, font })
    return Buffer.from(await doc.save())
  },
  async fermer() {},
}

async function pdfDeTest(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([595, 842])
  page.drawText('Devis de test', { x: 40, y: 790, size: 18, font })
  page.drawText('Signature :', { x: 40, y: 200, size: 12, font })
  return Buffer.from(await doc.save())
}

async function element(collection: string, id: string, data: Record<string, unknown>, le = T0): Promise<void> {
  await appliquerOperations(base, { appareil: 'test', operations: [{ opId: `${P}op-${compteur++}`, collection, id, champs: data, horloges: Object.fromEntries(Object.keys(data).map((k) => [k, le])), le }] })
}
async function lire(collection: string, id: string): Promise<Record<string, unknown>> {
  const [l] = await base.select().from(elements).where(and(eq(elements.collection, collection), eq(elements.id, id)))
  return (l?.data ?? {}) as Record<string, unknown>
}

// Un pixel PNG (signature dessinée).
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'scel-stock-'))
  dossierCles = await mkdtemp(join(tmpdir(), 'scel-cles-'))
  if (!disponible) return
  await preparerCles(base, dossierCles, MOT_DE_PASSE, KEY_ID, new Date(T0))
  oublierClesEnCache()
  cles = await chargerCles(base, { dossier: dossierCles, motDePasse: MOT_DE_PASSE, keyId: KEY_ID })
  shaOrig = await stockerFichier(base, dossier, await pdfDeTest(), 'DV-2026-001.pdf', 'application/pdf', 1)
  await element('settings', 'entreprise', { nom: 'Entreprise Test', email: 'contact@example.test' })
  await element('contacts', `${P}c`, { id: `${P}c`, type: 'client', prenom: 'Jean', nom: 'Test', email: 'jean.test@example.test', tel: '06 00 00 00 00' })
  await element('docs', `${P}d`, { id: `${P}d`, cid: `${P}c`, kind: 'devis', ref: 'DV-2026-001', title: 'Traitement anticalcaire', date: '2026-11-04', amount: 120000, status: 'envoyé', visible: true, url: `/api/files/${shaOrig}?v=orig`, fileName: 'DV-2026-001.pdf', sig: { sentAt: '2026-11-04', viewedAt: '', signedAt: '', email: 'jean.test@example.test', message: 'Merci', fields: [] } })
})
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    if (ids.length) {
      await supprimerJournal(base, ids)
      await base.delete(codesSignature).where(inArray(codesSignature.enveloppeId, ids))
      await base.delete(sessionsSignature).where(inArray(sessionsSignature.enveloppeId, ids))
      await base.delete(enveloppes).where(inArray(enveloppes.id, ids))
    }
    await base.delete(clesSignature).where(eq(clesSignature.id, KEY_ID))
    await base.delete(elements).where(like(elements.id, `${P}%`))
    if (shaOrig) await base.delete(fichiers).where(eq(fichiers.sha256, shaOrig))
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
  await rm(dossierCles, { recursive: true, force: true })
})

describe.skipIf(!disponible)('scellement complet (base de test, CA temporaire)', () => {
  it('signe, scelle (PAdES), construit la preuve, réécrit le document, met l’e-mail en file ; verifierPdf', async () => {
    const champs = [
      { id: 'f1', type: 'signature' as const, page: 1, x: 10, y: 78, w: 30, h: 8 },
      { id: 'f2', type: 'date' as const, page: 1, x: 45, y: 78, w: 20, h: 4 },
      { id: 'f3', type: 'mention' as const, page: 1, x: 45, y: 83, w: 30, h: 4 },
      { id: 'f4', type: 'case' as const, page: 1, x: 10, y: 90, w: 3, h: 2 },
      { id: 'f5', type: 'texte' as const, page: 1, x: 15, y: 90, w: 40, h: 3 },
    ]
    const env = await creerEnveloppe(base, dossier, { documentId: `${P}d`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean.test@example.test' }, champs, message: 'Merci', fichierOrigSha: shaOrig }, T0)
    const { code } = await creerCode(base, env.enveloppeId, ctx, T0 + 1000)
    const v = await verifierCode(base, env.enveloppeId, code, ctx, T0 + 2000)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    let t = T0 + 3000
    const maintenant = () => (t += 1000)
    const demande = { enveloppeId: env.enveloppeId, consentement: true, sessionJeton: v.sessionJeton, contexte: ctx, champs: [{ id: 'f1', valeur: PNG_1PX }, { id: 'f4', valeur: 'oui' }, { id: 'f5', valeur: 'Référence client : été 2026 — ☺' }] }

    expect(await signer(base, dossier, { ...demande, consentement: false }, { imprimeur, maintenant, cles })).toMatchObject({ ok: false, raison: 'consentement' })
    expect(await signer(base, dossier, { ...demande, sessionJeton: 'x'.repeat(43) }, { imprimeur, maintenant, cles })).toMatchObject({ ok: false, raison: 'session' })
    expect(await signer(base, dossier, { ...demande, champs: [] }, { imprimeur, maintenant, cles })).toMatchObject({ ok: false, raison: 'champs' })

    const r = await signer(base, dossier, demande, { imprimeur, maintenant, cles })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const preuve: DossierPreuve = r.preuve
    expect(preuve).toMatchObject({ engine: `${MARQUE_SIGN} (moteur interne)`, alg: 'RSA-PSS-3072 · SHA-256', keyId: KEY_ID, hashOrig: shaOrig, otpCh: 'Email', otpTo: 'je••••est', signer: 'Jean Test', email: 'jean.test@example.test', tel: '06 00 00 00 00', device: 'Ordinateur', os: 'macOS 14.6', browser: 'Safari 17', ip: '203.0.113.9', fields: '5 · signature, date, mention « Bon pour accord », cases à cocher, texte libre' })
    expect(preuve.id).toMatch(/^PRV-2026-[0-9A-F]{6}$/)
    expect(preuve.journal.map((e) => e.type)).toEqual(['envoi', 'code_envoye', 'code_valide', 'champs_remplis', 'consentement', 'signature', 'scellement', 'copie_envoyee'])
    expect(preuve.events.map((e) => e[4])).toEqual(['icon-send', 'icon-message-square-lock', 'icon-shield-check', 'icon-pen-line', 'icon-badge-check', 'icon-badge-check', 'icon-lock', 'icon-mail-check'])
    expect(preuve.events[0]!.slice(0, 2)).toEqual(['2026-11-04', '14:05:00'])
    expect(await verifierChaine(base, env.enveloppeId)).toEqual({ ok: true })
    expect(verifierSceau(cles.certificatPem, preuve.hashSigned, preuve.seal)).toBe(true)
    expect(verifierSceau(cles.certificatPem, preuve.hashOrig, preuve.seal)).toBe(false)

    // Fichiers : PDF signé (2 pages : document + certificat), certificat, ZIP ; empreintes exactes.
    const signe = await readFile(cheminFichier(dossier, r.fichierSigneSha))
    expect(createHash('sha256').update(signe).digest('hex')).toBe(preuve.hashSigned)
    expect(preuve.fichiers.signe).toBe(`/api/files/${r.fichierSigneSha}?v=orig`)
    expect(signe.includes('/ByteRange')).toBe(true)
    expect((await PDFDocument.load(signe)).getPageCount()).toBe(2)
    const zip = await readFile(cheminFichier(dossier, preuve.fichiers.zip.slice('/api/files/'.length, -'?v=orig'.length)))
    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    expect(zip.includes(Buffer.from(`${preuve.id}-journal.json`))).toBe(true)
    expect(imprimeur.html.some((h) => h.includes('Certificat de signature') && h.includes(preuve.id) && h.includes(shaOrig))).toBe(true)
    expect(imprimeur.html.some((h) => h.includes('Certificat de preuve') && h.includes('copie_envoyee'))).toBe(true)

    // Enveloppe, document du CRM (horloge serveur) et e-mail en file.
    const [ligne] = await base.select().from(enveloppes).where(eq(enveloppes.id, env.enveloppeId))
    expect(ligne).toMatchObject({ statut: 'signee', hashSigned: preuve.hashSigned, preuveId: preuve.id, cleId: KEY_ID, fichierSigneSha: r.fichierSigneSha })
    const doc = await lire('docs', `${P}d`)
    expect(doc).toMatchObject({ status: 'signé', signedVia: 'électronique', signedAt: '2026-11-04', urlSigne: preuve.fichiers.signe })
    expect(doc.sig).toMatchObject({ sentAt: '2026-11-04', signedAt: '2026-11-04', viewedAt: '2026-11-04', enveloppeId: env.enveloppeId })
    expect((doc.proof as DossierPreuve).id).toBe(preuve.id)
    const mails = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}::text like ${`%${preuve.id}%`}`))
    expect(mails).toHaveLength(1)
    const act = mails[0]!.data as Record<string, unknown>
    expect(act).toMatchObject({ cid: `${P}c`, type: 'mailauto', text: 'Votre document signé — DV-2026-001' })
    expect(act.mail).toMatchObject({ auto: true, from: 'contact@example.test', to: 'jean.test@example.test', envoi: 'a_envoyer', modele: 'signature', attachments: ['DV-2026-001-signé.pdf'] })
    // Seul le PDF signé est joint : le certificat de preuve et le ZIP restent dans le CRM (jamais envoyés aux signataires).
    expect((act.mail as { fichiers: unknown[] }).fichiers).toHaveLength(1)
    expect((act.mail as { body: string }).body).toContain('Le document signé est joint à cet e-mail.')
    expect((act.mail as { gabarit?: unknown }).gabarit).toMatchObject({ modele: 'signature', preuveId: preuve.id })
    expect((act.mail as { fichiers: { url: string; doc?: string }[] }).fichiers[0]).toMatchObject({ url: preuve.fichiers.signe, doc: `${P}d` })
    await base.delete(elements).where(eq(elements.id, String(act.id)))

    // Jamais deux signatures.
    expect(await signer(base, dossier, demande, { imprimeur, maintenant, cles })).toMatchObject({ ok: false, raison: 'etat' })

    // Vérification sans réseau : PDF signé accepté ; un octet modifié détecté ; PDF non signé refusé.
    const ok = await verifierPdf(signe, { base })
    expect(ok).toMatchObject({ signeParMarque: true, integre: true, keyId: KEY_ID, preuveId: preuve.id })
    expect(ok.signeLe && Math.abs(Date.parse(ok.signeLe) - (T0 + 3000)) < 60_000).toBe(true)
    const altere = Buffer.from(signe)
    const i = altere.indexOf('Devis de test')
    const k = i >= 0 ? i : 100
    altere[k] = (altere[k] ?? 0) ^ 0x01
    const ko = await verifierPdf(altere, { base })
    expect(ko.integre).toBe(false)
    expect(ko.signeParMarque).toBe(false)
    expect(ko.preuveId).toBeUndefined()
    const sansCle = await verifierPdf(signe, { certificatsPem: [] })
    expect(sansCle).toMatchObject({ signeParMarque: false, integre: true })
    expect(await verifierPdf(await pdfDeTest(), { base })).toMatchObject({ signeParMarque: false, integre: false })
    expect(await verifierPdf(Buffer.from('bonjour'), { base })).toMatchObject({ signeParMarque: false, integre: false })
  })

  it('devis sans numéro : signature possible, e-mail et fichiers nommés d’après l’intitulé, jamais de faux numéro', async () => {
    await element('docs', `${P}e`, { id: `${P}e`, cid: `${P}c`, kind: 'devis', ref: 'N° en attente', refProvisoire: true, title: 'Terrasse nord', date: '2026-11-04', amount: 1000, status: 'envoyé', visible: true, url: `/api/files/${shaOrig}?v=orig`, fileName: 'x.pdf' })
    const champs = [{ id: 'f1', type: 'signature' as const, page: 1, x: 10, y: 78, w: 30, h: 8 }]
    const env = await creerEnveloppe(base, dossier, { documentId: `${P}e`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean.test@example.test' }, champs, message: '', fichierOrigSha: shaOrig }, T0)
    const { code } = await creerCode(base, env.enveloppeId, ctx, T0 + 1000)
    const v = await verifierCode(base, env.enveloppeId, code, ctx, T0 + 2000)
    if (!v.ok) throw new Error('code refusé')
    let t = T0 + 3000
    const debut = imprimeur.html.length
    const r = await signer(base, dossier, { enveloppeId: env.enveloppeId, consentement: true, sessionJeton: v.sessionJeton, contexte: ctx, champs: [{ id: 'f1', valeur: PNG_1PX }] }, { imprimeur, maintenant: () => (t += 1000), cles })
    if (!r.ok) throw new Error(`signature refusée : ${JSON.stringify(r)}`)
    expect(imprimeur.html.slice(debut).join(' ')).not.toMatch(/en attente|à compléter|undefined|\(\)/)
    const [act] = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}::text like ${`%${r.preuve.id}%`}`))
    expect(act!.data).toMatchObject({ text: 'Votre document signé' })
    expect((act!.data as { mail: object }).mail).toMatchObject({ subject: 'Votre document signé', attachments: ['Terrasse nord-signé.pdf'] })
    await base.delete(elements).where(eq(elements.id, act!.id))
  })
})
