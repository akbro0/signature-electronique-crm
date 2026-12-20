/**
 * Plusieurs signataires sur la base de test (CA temporaire, imprimante simulée) : création (liens personnels, champs
 * attribués, compatibilité du premier signataire avec l'enveloppe), isolation des champs et des codes, finalisation
 * seulement quand tous les obligatoires ont signé (progression sur le document), ordre séquentiel, compatibilité
 * d'une enveloppe à signataire unique (signataire virtuel).
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, inArray, like, sql } from 'drizzle-orm'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { clesSignature, codesSignature, elements, enveloppes, fichiers, sessionsSignature, signataires as tableSignataires } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { appliquerOperations } from '@/branchements/moteur-crm'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { MARQUE_SIGN, type ChampSignature, type Signataire } from '@/signature/contrat-complet'
import { SUJETS_PROGRESSION, type GabaritSignature } from '@/signature/emails-contrat'
import { identifiantCle, preparerCles } from '@/signature/serveur/ca'
import { chargerCles, oublierClesEnCache, type Cles } from '@/signature/serveur/cles'
import { stockerFichier } from '@/branchements/documents-crm'
import { creerCode, creerEnveloppe, lireParJeton, verifierCode } from '@/signature/serveur/enveloppes'
import { lireJournal, supprimerJournal, verifierChaine } from '@/signature/serveur/journal'
import {
  creerCodeSignataire,
  creerEnveloppeMulti,
  lireParJetonSignataire,
  lireSignataires,
  ouvrirSignataire,
  signerSignataire,
  verifierCodeSignataire,
  verifierSessionSignataire,
  type LigneSignataire,
} from '@/signature/serveur/signataires'
import type { Imprimeur } from '@/signature/serveur/types'

const disponible = await baseTestDisponible()
const P = `multi-${Date.now().toString(36)}-`
const { pool, base } = ouvrirBaseTest()
const MOT_DE_PASSE = 'mot-de-passe-de-test-123'
const KEY_ID = identifiantCle(2026, 70 + Math.floor(Math.random() * 10))
const ESPACE = 'https://espace.example.test'
let dossier = ''
let dossierCles = ''
let cles: Cles
let shaOrig = ''
const T0 = Date.UTC(2026, 10, 5, 9, 0, 0)
const ctx = { ip: '203.0.113.11', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15' }
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
let compteur = 0

const imprimeur: Imprimeur = {
  async imprimer() {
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
  page.drawText('Contrat de test (deux signataires)', { x: 40, y: 790, size: 16, font })
  return Buffer.from(await doc.save())
}

async function element(collection: string, id: string, data: Record<string, unknown>, le = T0): Promise<void> {
  await appliquerOperations(base, { appareil: 'test', operations: [{ opId: `${P}op-${compteur++}`, collection, id, champs: data, horloges: Object.fromEntries(Object.keys(data).map((k) => [k, le])), le }] })
}
async function lire(collection: string, id: string): Promise<Record<string, unknown>> {
  const [l] = await base.select().from(elements).where(and(eq(elements.collection, collection), eq(elements.id, id)))
  return (l?.data ?? {}) as Record<string, unknown>
}
async function docDeTest(n: string): Promise<string> {
  const id = `${P}${n}`
  await element('docs', id, { id, cid: `${P}c`, kind: 'devis', ref: `DV-2026-${n}`, title: `Contrat ${n}`, date: '2026-11-05', amount: 150000, status: 'envoyé', visible: true, url: `/api/files/${shaOrig}?v=orig`, sig: { sentAt: '2026-11-05', viewedAt: '', signedAt: '', email: 'anne.dupont@example.test', message: '', fields: [] } })
  return id
}
const A = { id: 'sgA', type: 'dirigeant' as const, prenom: 'Anne', nom: 'Dupont', societe: 'ABC Hôtels', fonction: 'Directrice', role: 'Client', email: 'anne.dupont@example.test', telephone: '06 00 00 00 01', qualite: 'signant au nom de la société ABC Hôtels en qualité de Directrice', obligatoire: true }
const B = { id: 'sgB', type: 'particulier' as const, prenom: 'Bruno', nom: 'Martin', email: 'bruno.martin@example.test', obligatoire: true }
const champs = (): (ChampSignature | Omit<ChampSignature, 'signataireId' | 'obligatoire'>)[] => [
  { id: 'f1', type: 'signature', page: 1, x: 10, y: 70, w: 30, h: 8, signataireId: 'sgA', obligatoire: true },
  { id: 'f2', type: 'signature', page: 1, x: 55, y: 70, w: 30, h: 8, signataireId: 'sgB', obligatoire: true },
  { id: 'f3', type: 'date', page: 1, x: 10, y: 80, w: 20, h: 4 }, // sans signataire : au premier
  { id: 'f4', type: 'case', page: 1, x: 55, y: 80, w: 3, h: 2, signataireId: 'sgB', obligatoire: false },
  { id: 'f5', type: 'qualite', page: 1, x: 10, y: 85, w: 40, h: 3, signataireId: 'sgA', obligatoire: false },
]
async function sessionDe(env: { enveloppeId: string }, s: LigneSignataire, t: number): Promise<string> {
  const e = (await base.select().from(enveloppes).where(eq(enveloppes.id, env.enveloppeId)))[0]!
  const { code } = await creerCodeSignataire(base, e, s, ctx, t)
  const v = await verifierCodeSignataire(base, e, s, code, ctx, t + 1)
  if (!v.ok) throw new Error('code refusé')
  return v.sessionJeton
}
type MailCapture = { to: string; subject: string; body: string; modele: string; gabarit?: GabaritSignature; masquerApresEnvoi?: string[] }
/** E-mails mis en file pour le document de test « n » (sujet avec son titre ou sa référence). */
async function mailsDe(n: string): Promise<MailCapture[]> {
  const sujet = sql`${elements.data}->'mail'->>'subject'`
  const l = await base
    .select()
    .from(elements)
    .where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`(${sujet} like ${`%Contrat ${n}`} or ${sujet} like ${`%DV-2026-${n} %`})`))
    .orderBy(elements.id)
  return l.map((x) => (x.data as { mail: MailCapture }).mail)
}
const jetonDuMail = (body: unknown): string => /\/signer\/([A-Za-z0-9_-]{43})/.exec(String(body))![1]!
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'multi-stock-'))
  dossierCles = await mkdtemp(join(tmpdir(), 'multi-cles-'))
  if (!disponible) return
  await preparerCles(base, dossierCles, MOT_DE_PASSE, KEY_ID, new Date(T0))
  oublierClesEnCache()
  cles = await chargerCles(base, { dossier: dossierCles, motDePasse: MOT_DE_PASSE, keyId: KEY_ID })
  shaOrig = await stockerFichier(base, dossier, await pdfDeTest(), 'contrat-test.pdf', 'application/pdf', 1)
  await element('settings', 'entreprise', { nom: 'Entreprise Test', email: 'contact@example.test' })
  await element('contacts', `${P}c`, { id: `${P}c`, type: 'client', prenom: 'Anne', nom: 'Dupont', entreprise: 'ABC Hôtels', email: 'anne.dupont@example.test', tel: '06 00 00 00 01' })
})
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    if (ids.length) {
      await supprimerJournal(base, ids)
      await base.delete(tableSignataires).where(inArray(tableSignataires.enveloppeId, ids))
      for (const id of ids) {
        await base.delete(codesSignature).where(like(codesSignature.enveloppeId, `${id}%`))
        await base.delete(sessionsSignature).where(like(sessionsSignature.enveloppeId, `${id}%`))
      }
      await base.delete(enveloppes).where(inArray(enveloppes.id, ids))
    }
    await base.delete(clesSignature).where(eq(clesSignature.id, KEY_ID))
    await base.delete(elements).where(like(elements.id, `${P}%`))
    await base.delete(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`))
    if (shaOrig) await base.delete(fichiers).where(eq(fichiers.sha256, shaOrig))
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
  await rm(dossierCles, { recursive: true, force: true })
})

describe.skipIf(!disponible)('plusieurs signataires (base de test, CA temporaire)', () => {
  it('crée les signataires avec leur lien personnel, attribue les champs, garde le premier signataire sur l’enveloppe (compat) ; un code par signataire', async () => {
    const docId = await docDeTest('a')
    const cree = await creerEnveloppeMulti(base, dossier, { documentId: docId, compteId: `${P}c`, signataires: [A, B], champs: champs() as ChampSignature[], message: 'Merci', fichierOrigSha: shaOrig }, T0)
    expect(cree.signataires).toHaveLength(2)
    const [sa, sb] = cree.signataires
    expect(sa!.jeton).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(sb!.jeton).toMatch(/^[A-Za-z0-9_-]{43}$/) // sans ordre : tout le monde est prévenu
    expect(sa!.signataire.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(sa!.signataire).toMatchObject({ type: 'dirigeant', prenom: 'Anne', nom: 'Dupont', societe: 'ABC Hôtels', qualite: A.qualite, statut: 'en_attente', obligatoire: true })
    expect(sa!.signataire.jetonHash).toBe(sha(sa!.jeton!))
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.id, cree.enveloppeId))
    expect(env).toMatchObject({ signataireNom: 'Anne Dupont', signataireEmail: A.email, jetonHash: sha(sa!.jeton!), statut: 'envoyee' })
    // Champs : identifiants du CRM remplacés, champ sans signataire → premier, obligatoire par défaut sur la signature.
    const ch = env!.champs as ChampSignature[]
    expect(ch.map((c) => [c.id, c.signataireId === sa!.signataire.id ? 'A' : c.signataireId === sb!.signataire.id ? 'B' : '?', c.obligatoire])).toEqual([['f1', 'A', true], ['f2', 'B', true], ['f3', 'A', false], ['f4', 'B', false], ['f5', 'A', false]])
    // Chaque signataire ne voit que ses champs.
    const la = await lireParJetonSignataire(base, sa!.jeton!, T0 + 1)
    const lb = await lireParJetonSignataire(base, sb!.jeton!, T0 + 1)
    expect(la.ok && la.champs.map((c) => c.id)).toEqual(['f1', 'f3', 'f5'])
    expect(lb.ok && lb.champs.map((c) => c.id)).toEqual(['f2', 'f4'])
    expect(lb.ok && lb.signataires.map((s) => s.email)).toEqual([A.email, B.email])
    expect(await lireParJetonSignataire(base, 'x'.repeat(43), T0)).toEqual({ ok: false, raison: 'introuvable' })
    expect((await lireParJeton(base, sa!.jeton!, T0 + 1)).ok).toBe(true) // lien du premier = lien de l'enveloppe (compatibilité signataire unique)
    // Ouverture par signataire : une entrée de journal chacun, enveloppe « ouverte » une fois.
    await ouvrirSignataire(base, env!, sb!.signataire, ctx, T0 + 2)
    await ouvrirSignataire(base, env!, sb!.signataire, ctx, T0 + 3)
    await ouvrirSignataire(base, env!, sa!.signataire, ctx, T0 + 4)
    expect((await lireJournal(base, env!.id)).map((e) => [e.type, e.details?.signataireId === sb!.signataire.id ? 'B' : e.details?.signataireId === sa!.signataire.id ? 'A' : '-'])).toEqual([['envoi', '-'], ['ouverture', 'B'], ['ouverture', 'A']])
    expect((await lireSignataires(base, env!.id)).map((s) => s.statut)).toEqual(['ouvert', 'ouvert'])
    // Codes : indépendants (celui de A ne vaut pas pour B), session personnelle.
    const { code: codeA } = await creerCodeSignataire(base, env!, sa!.signataire, ctx, T0 + 10)
    const { code: codeB } = await creerCodeSignataire(base, env!, sb!.signataire, ctx, T0 + 11)
    if (codeA !== codeB) expect(await verifierCodeSignataire(base, env!, sb!.signataire, codeA, ctx, T0 + 12)).toMatchObject({ ok: false, raison: 'incorrect' })
    const vb = await verifierCodeSignataire(base, env!, sb!.signataire, codeB, ctx, T0 + 13)
    expect(vb.ok).toBe(true)
    if (!vb.ok) return
    expect(await verifierSessionSignataire(base, env!.id, sb!.signataire.id, vb.sessionJeton, T0 + 14)).toBe(true)
    expect(await verifierSessionSignataire(base, env!.id, sa!.signataire.id, vb.sessionJeton, T0 + 14)).toBe(false)
    const va = await verifierCodeSignataire(base, env!, sa!.signataire, codeA, ctx, T0 + 15)
    expect(va.ok).toBe(true) // le code de A n'a pas été consommé par l'essai de B
    expect(await verifierChaine(base, env!.id)).toEqual({ ok: true })
  })

  it('finalise seulement quand tous les signataires obligatoires ont signé ; progression sur le document ; mention de qualité', async () => {
    const docId = await docDeTest('b')
    const cree = await creerEnveloppeMulti(base, dossier, { documentId: docId, compteId: `${P}c`, signataires: [A, B], champs: champs() as ChampSignature[], message: '', fichierOrigSha: shaOrig }, T0)
    const [sa, sb] = cree.signataires.map((x) => x.signataire)
    let t = T0 + 1000
    const maintenant = () => (t += 1000)
    const opts = { imprimeur, maintenant, cles, dossierCles, espaceUrl: ESPACE }

    // B signe en premier (pas d'ordre) : enveloppe partiellement signée, document toujours « envoyé ».
    const sessionB = await sessionDe(cree, sb!, T0 + 100)
    const rb = await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sb!.id, champs: [{ id: 'f2', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionB, contexte: ctx }, opts)
    expect(rb).toMatchObject({ ok: true, finalise: false, suivants: [] })
    let [env] = await base.select().from(enveloppes).where(eq(enveloppes.id, cree.enveloppeId))
    expect(env!.statut).toBe('partiellement_signee')
    const ligneB = (await lireSignataires(base, cree.enveloppeId)).find((s) => s.id === sb!.id)!
    expect(ligneB.statut).toBe('signe')
    expect(ligneB.imageSignatureSha).toMatch(/^[0-9a-f]{64}$/)
    expect(ligneB.hashSignature).toMatch(/^[0-9a-f]{64}$/)
    let doc = await lire('docs', docId)
    expect(doc.status).toBe('envoyé')
    const sigB = (doc.sig as { signataires: Signataire[] }).signataires
    expect(sigB.map((s) => [s.email, s.statut])).toEqual([[A.email, 'en_attente'], [B.email, 'signe']])
    expect(await lireParJetonSignataire(base, cree.signataires[1]!.jeton!, maintenant())).toMatchObject({ ok: false, raison: 'deja_signe' })
    // E-mails de progression : B reçoit « Signature reçue » (sans lien), A « Votre signature est attendue » (nouveau lien).
    const progB = (await mailsDe('b')).filter((m) => m.modele.startsWith('progression'))
    expect(progB.map((m) => [m.to, m.modele]).sort()).toEqual([[A.email, 'progression_attente'], [B.email, 'progression_signe']])
    const recu = progB.find((m) => m.to === B.email)!
    expect(recu.subject).toBe(SUJETS_PROGRESSION.progression_signe('Contrat b'))
    expect(recu.body).toContain('Signature reçue. Vous recevrez le document signé dès que tous les signataires auront signé.')
    expect(recu.gabarit).toMatchObject({ modele: 'progression_signe', destinataire: 'Bruno Martin', document: { titre: 'Contrat b', ref: 'DV-2026-b' }, progression: { signes: ['Bruno Martin'], restants: ['Anne Dupont'], vientDeSigner: 'Bruno Martin' } })
    expect(recu.gabarit!.bouton).toBeUndefined()
    expect(recu.masquerApresEnvoi).toBeUndefined()
    const attente = progB.find((m) => m.to === A.email)!
    expect(attente.subject).toBe(SUJETS_PROGRESSION.progression_attente('Contrat b'))
    expect(attente.body).toContain('Bruno Martin a signé le document. Nous attendons maintenant votre signature.')
    const jetonA = jetonDuMail(attente.body)
    expect(attente.masquerApresEnvoi).toEqual([jetonA])
    expect(attente.gabarit).toMatchObject({ modele: 'progression_attente', destinataire: 'Anne Dupont', bouton: { url: `${ESPACE}/signer/${jetonA}` }, progression: { restants: ['Anne Dupont'] } })
    // L'ancien lien de A n'est plus valable (jeton jamais conservé en clair) ; le nouveau l'est.
    expect((await lireParJetonSignataire(base, cree.signataires[0]!.jeton!, maintenant())).ok).toBe(false)
    expect((await lireParJetonSignataire(base, jetonA, maintenant())).ok).toBe(true)
    // B ne peut pas signer deux fois ; A ne peut pas utiliser la session de B.
    expect(await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sb!.id, champs: [{ id: 'f2', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionB, contexte: ctx }, opts)).toMatchObject({ ok: false, raison: 'etat' })
    expect(await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sa!.id, champs: [{ id: 'f1', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionB, contexte: ctx }, opts)).toMatchObject({ ok: false, raison: 'session' })

    // A : dessin manquant → refus « champs » ; A ne peut pas remplir le champ de B.
    const sessionA = await sessionDe(cree, sa!, T0 + 200)
    const demandeA = { enveloppeId: cree.enveloppeId, signataireId: sa!.id, consentement: true, sessionJeton: sessionA, contexte: ctx }
    expect(await signerSignataire(base, dossier, { ...demandeA, champs: [{ id: 'f3', valeur: '05/11/2026' }] }, opts)).toMatchObject({ ok: false, raison: 'champs', manquants: ['f1'] })
    const ra = await signerSignataire(base, dossier, { ...demandeA, champs: [{ id: 'f1', valeur: PNG_1PX }, { id: 'f2', valeur: 'data:image/png;base64,AAAA' }, { id: 'f4', valeur: 'oui' }] }, opts)
    expect(ra.ok && ra.finalise).toBe(true)
    if (!ra.ok || !ra.finalise) return
    expect(ra.preuve.signer).toBe('Anne Dupont, Bruno Martin')
    expect(ra.preuve.email).toBe(`${A.email}, ${B.email}`)
    expect(ra.preuve.tel).toBe(A.telephone)
    ;[env] = await base.select().from(enveloppes).where(eq(enveloppes.id, cree.enveloppeId))
    expect(env).toMatchObject({ statut: 'signee', preuveId: ra.preuve.id, hashSigned: ra.preuve.hashSigned })
    const ch = env!.champs as ChampSignature[]
    expect(ch.find((c) => c.id === 'f2')!.valeur).toBe(PNG_1PX) // la valeur de B n'a pas été écrasée par A
    expect(ch.find((c) => c.id === 'f4')!.valeur).toBe('') // le champ de B n'est pas modifiable par A
    expect(ch.find((c) => c.id === 'f3')!.valeur).toBe('05/11/2026')
    expect(ch.find((c) => c.id === 'f5')!.valeur).toBe(A.qualite) // mention de qualité remplie
    doc = await lire('docs', docId)
    expect(doc).toMatchObject({ status: 'signé', signedVia: 'électronique', signedAt: '2026-11-05', urlSigne: ra.preuve.fichiers.signe })
    expect((doc.sig as { signataires: Signataire[] }).signataires.map((s) => s.statut)).toEqual(['signe', 'signe'])
    expect((await lireSignataires(base, cree.enveloppeId)).map((s) => s.statut)).toEqual(['signe', 'signe'])
    const signe = await readFile(cheminFichier(dossier, ra.fichierSigneSha))
    expect((await PDFDocument.load(signe)).getPageCount()).toBe(2)
    const types = (await lireJournal(base, cree.enveloppeId)).map((e) => e.type as string)
    // Chaîne complète : certificat personnel et PDF du signataire, signature, finalisation, sceau de l'outil, copies.
    expect(types.slice(-7)).toEqual(['consentement', 'certificat_signataire', 'signature_signataire', 'signature', 'finalisation', 'scellement', 'copie_envoyee'])
    expect(types.filter((x) => x === 'signature')).toHaveLength(2)
    expect(types.filter((x) => x === 'signature_signataire')).toHaveLength(2)
    expect(types.filter((x) => x === 'scellement')).toHaveLength(1)
    // Dossier de preuve complet : deux signataires avec leur certificat personnel, PDF « Dossier de preuve » et ZIP complet.
    const complet = ra.preuve.complet!
    expect(complet.signataires.map((x) => x.statut)).toEqual(['signe', 'signe'])
    expect(complet.signataires.every((x) => x.certificatPersonnel?.empreinte)).toBe(true)
    expect(complet.signatures).toHaveLength(2)
    expect(complet.niveau).toBe(`Signature électronique simple · ${MARQUE_SIGN}`)
    expect(ra.preuve.fichiers.dossier).toMatch(/^\/api\/files\/[0-9a-f]{64}/)
    expect(ra.preuve.fichiers.zip).toMatch(/^\/api\/files\/[0-9a-f]{64}/)
    expect((await lireSignataires(base, cree.enveloppeId)).every((x) => x.certificatPem && x.certificatEmpreinte && x.hashSignature)).toBe(true)
    expect(await verifierChaine(base, cree.enveloppeId)).toEqual({ ok: true })
    // Une copie « Votre document signé » par signataire.
    const mails = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}::text like ${`%${ra.preuve.id}%`}`))
    expect(mails.map((m) => (m.data as { mail: { to: string } }).mail.to).sort()).toEqual([A.email, B.email].sort())
    for (const m of mails) expect((m.data as { mail: MailCapture }).mail.gabarit).toMatchObject({ modele: 'signature', preuveId: ra.preuve.id, progression: { signes: ['Anne Dupont', 'Bruno Martin'], restants: [] } })
    expect((await mailsDe('b')).filter((m) => m.modele.startsWith('progression'))).toHaveLength(2) // aucune progression quand le dernier signe
    for (const m of mails) await base.delete(elements).where(eq(elements.id, m.id))
  })

  it('ordre séquentiel : le second reçoit son lien après la signature du premier ; un signataire facultatif ne retient pas la finalisation', async () => {
    const docId = await docDeTest('c')
    const C = { ...B, id: 'sgC', email: 'claire.observatrice@example.test', prenom: 'Claire', nom: 'Robert', obligatoire: false, ordre: 3 }
    const cree = await creerEnveloppeMulti(base, dossier, { documentId: docId, compteId: `${P}c`, signataires: [{ ...A, ordre: 1 }, { ...B, ordre: 2 }, C], champs: [...champs(), { id: 'f6', type: 'signature', page: 1, x: 10, y: 90, w: 30, h: 8, signataireId: 'sgC', obligatoire: false }] as ChampSignature[], message: '', fichierOrigSha: shaOrig }, T0)
    const [sa, sb, sc] = cree.signataires
    expect(sa!.jeton).not.toBeNull()
    expect(sb!.jeton).toBeNull()
    expect(sc!.jeton).toBeNull()
    let t = T0 + 1000
    const maintenant = () => (t += 1000)
    const opts = { imprimeur, maintenant, cles, dossierCles, espaceUrl: ESPACE }
    // Avant la signature de A, le lien de B n'existe pas ; sa ligne attend son tour.
    const avant = await lireSignataires(base, cree.enveloppeId)
    expect(avant.map((s) => s.ordre)).toEqual([1, 2, 3])
    // A signe → B prévenu (e-mail avec un nouveau lien dont l'empreinte est en base), C pas encore.
    const sessionA = await sessionDe(cree, sa!.signataire, T0 + 100)
    const ra = await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sa!.signataire.id, champs: [{ id: 'f1', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionA, contexte: ctx }, opts)
    expect(ra.ok && !ra.finalise && ra.suivants.map((s) => s.email)).toEqual([B.email])
    const mailsB = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->'mail'->>'to' = ${B.email}`, sql`${elements.data}->>'text' like ${`%DV-2026-c%`}`))
    expect(mailsB).toHaveLength(1)
    const mailB = (mailsB[0]!.data as { mail: MailCapture }).mail
    expect(mailB.modele).toBe('a_signer')
    expect(mailB.body).toContain('Anne Dupont a déjà signé ce document.')
    expect(mailB.gabarit).toMatchObject({ modele: 'a_signer', destinataire: 'Bruno Martin', progression: { signes: ['Anne Dupont'], vientDeSigner: 'Anne Dupont' } })
    expect(mailB.gabarit!.bouton!.url).toBe(`${ESPACE}/signer/${jetonDuMail(mailB.body)}`)
    const tousC = await mailsDe('c')
    expect(tousC.filter((m) => m.to === B.email)).toHaveLength(1) // pas de doublon avec l'ordre séquentiel
    expect(tousC.filter((m) => m.modele === 'progression_attente')).toHaveLength(0)
    expect(tousC.filter((m) => m.to === A.email).map((m) => m.modele)).toEqual(['progression_signe'])
    const jetonB = jetonDuMail(mailB.body)
    expect(mailB.masquerApresEnvoi).toEqual([jetonB])
    const ligneB = (await lireSignataires(base, cree.enveloppeId)).find((s) => s.id === sb!.signataire.id)!
    expect(ligneB.jetonHash).toBe(sha(jetonB))
    expect((await lireParJetonSignataire(base, jetonB, maintenant())).ok).toBe(true)
    expect(await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->'mail'->>'to' = ${C.email}`))).toHaveLength(0)
    // B signe → tous les obligatoires ont signé : finalisation, C (facultatif) non prévenu.
    const sessionB = await sessionDe(cree, ligneB, T0 + 200)
    const rb = await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sb!.signataire.id, champs: [{ id: 'f2', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionB, contexte: ctx }, opts)
    expect(rb.ok && rb.finalise).toBe(true)
    if (!rb.ok || !rb.finalise) return
    expect(rb.preuve.signer).toBe('Anne Dupont, Bruno Martin')
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.id, cree.enveloppeId))
    expect(env!.statut).toBe('signee')
    expect((await lireSignataires(base, cree.enveloppeId)).map((s) => s.statut)).toEqual(['signe', 'signe', 'en_attente'])
    expect((await lire('docs', docId)).status).toBe('signé')
    const mails = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}::text like ${`%${rb.preuve.id}%`}`))
    for (const m of mails) await base.delete(elements).where(eq(elements.id, m.id))
    for (const m of mailsB) await base.delete(elements).where(eq(elements.id, m.id))
  })

  it('progression à trois (sans ordre) : chaque restant est prévenu ; une signature en cours garde son lien', async () => {
    const docId = await docDeTest('f')
    const C = { ...B, id: 'sgC', email: 'claire.robert@example.test', prenom: 'Claire', nom: 'Robert' }
    const cree = await creerEnveloppeMulti(base, dossier, { documentId: docId, compteId: `${P}c`, signataires: [A, B, C], champs: [...champs(), { id: 'f6', type: 'signature', page: 1, x: 10, y: 90, w: 30, h: 8, signataireId: 'sgC', obligatoire: true }] as ChampSignature[], message: '', fichierOrigSha: shaOrig }, T0)
    const [sa, sb, sc] = cree.signataires
    let t = T0 + 1000
    const maintenant = () => (t += 1000)
    // C a ouvert sa session (code vérifié) : sa signature est en cours.
    await sessionDe(cree, sc!.signataire, T0 + 500)
    const sessionA = await sessionDe(cree, sa!.signataire, T0 + 100)
    const ra = await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sa!.signataire.id, champs: [{ id: 'f1', valeur: PNG_1PX }], consentement: true, sessionJeton: sessionA, contexte: ctx }, { imprimeur, maintenant, cles, dossierCles, espaceUrl: ESPACE })
    expect(ra).toMatchObject({ ok: true, finalise: false, suivants: [] })
    const mails = await mailsDe('f')
    expect(mails.map((m) => [m.to, m.modele]).sort()).toEqual([[A.email, 'progression_signe'], [B.email, 'progression_attente'], [C.email, 'progression_attente']].sort())
    for (const m of mails) expect(m.gabarit?.modele).toBe(m.modele)
    const pourB = mails.find((m) => m.to === B.email)!
    expect(pourB.gabarit!.bouton!.url).toBe(`${ESPACE}/signer/${jetonDuMail(pourB.body)}`)
    expect((await lireParJetonSignataire(base, sb!.jeton!, maintenant())).ok).toBe(false)
    const pourC = mails.find((m) => m.to === C.email)!
    expect(pourC.gabarit!.bouton).toBeUndefined()
    expect(pourC.masquerApresEnvoi).toBeUndefined()
    expect(pourC.body).toContain('Anne Dupont a signé le document. Nous attendons maintenant votre signature.')
    expect((await lireParJetonSignataire(base, sc!.jeton!, maintenant())).ok).toBe(true) // lien de C conservé
    expect(pourB.gabarit!.progression).toEqual({ signes: ['Anne Dupont'], restants: ['Bruno Martin', 'Claire Robert'], vientDeSigner: 'Anne Dupont' })
  })

  it('tour de signature : le second ne peut pas signer avant le premier (ordre)', async () => {
    const docId = await docDeTest('d')
    const cree = await creerEnveloppeMulti(base, dossier, { documentId: docId, compteId: `${P}c`, signataires: [{ ...A, ordre: 1 }, { ...B, ordre: 2 }], champs: champs() as ChampSignature[], message: '', fichierOrigSha: shaOrig }, T0)
    const sb = cree.signataires[1]!.signataire
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.id, cree.enveloppeId))
    const { code } = await creerCodeSignataire(base, env!, sb, ctx, T0 + 1)
    const v = await verifierCodeSignataire(base, env!, sb, code, ctx, T0 + 2)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    expect(await signerSignataire(base, dossier, { enveloppeId: cree.enveloppeId, signataireId: sb.id, champs: [{ id: 'f2', valeur: PNG_1PX }], consentement: true, sessionJeton: v.sessionJeton, contexte: ctx }, { imprimeur, maintenant: () => T0 + 3, cles, dossierCles })).toMatchObject({ ok: false, raison: 'pas_son_tour' })
  })

  it('compatibilité signataire unique : enveloppe sans ligne signataire → signataire virtuel, codes et signature du parcours existant', async () => {
    const docId = await docDeTest('e')
    const e = await creerEnveloppe(base, dossier, { documentId: docId, compteId: `${P}c`, signataire: { nom: 'Anne Dupont', email: A.email }, champs: [{ id: 'f1', type: 'signature', page: 1, x: 10, y: 70, w: 30, h: 8 }], message: '', fichierOrigSha: shaOrig }, T0)
    const l = await lireParJetonSignataire(base, e.jeton, T0 + 1)
    expect(l.ok).toBe(true)
    if (!l.ok) return
    expect(l.signataire).toMatchObject({ id: '', nom: 'Anne Dupont', email: A.email, statut: 'en_attente', obligatoire: true })
    expect(l.champs.map((c) => c.id)).toEqual(['f1'])
    const { code } = await creerCodeSignataire(base, l.enveloppe, l.signataire, ctx, T0 + 2)
    // Même code que le parcours à signataire unique : verifierCode (enveloppe) l'accepte.
    const v = await verifierCode(base, e.enveloppeId, code, ctx, T0 + 3)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    expect(await verifierSessionSignataire(base, e.enveloppeId, '', v.sessionJeton, T0 + 4)).toBe(true)
    let t = T0 + 1000
    const r = await signerSignataire(base, dossier, { enveloppeId: e.enveloppeId, signataireId: '', champs: [{ id: 'f1', valeur: PNG_1PX }], consentement: true, sessionJeton: v.sessionJeton, contexte: ctx }, { imprimeur, cles, dossierCles, maintenant: () => (t += 1000) })
    expect(r.ok && r.finalise).toBe(true)
    if (!r.ok || !r.finalise) return
    expect(r.preuve.signer).toBe('Anne Dupont')
    expect((await lire('docs', docId)).status).toBe('signé')
    expect(await lireParJetonSignataire(base, e.jeton, t)).toMatchObject({ ok: false, raison: 'terminee', statut: 'signee' })
    const { code: c2 } = await creerCode(base, e.enveloppeId, ctx, T0).catch(() => ({ code: '' }))
    expect(c2).toBe('') // enveloppe terminée : plus de code
    const mails = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}::text like ${`%${r.preuve.id}%`}`))
    for (const m of mails) await base.delete(elements).where(eq(elements.id, m.id))
  })
})
