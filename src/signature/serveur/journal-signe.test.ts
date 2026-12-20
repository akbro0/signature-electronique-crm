/**
 * Journal signé et preuve complète sur la base de test : journal signé par la clé journal (réécriture, suppression et réorganisation
 * détectées), tables de preuve en ajout seul (UPDATE / DELETE refusés par la migration 0006), versions de documents,
 * ancrage quotidien (ligne signée, fichier immuable, e-mail, journal), vérification d'intégrité (écart sur un PDF modifié).
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq, inArray, isNull, like, or, sql } from 'drizzle-orm'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ancragesJournal, codesSignature, elements, enveloppes, evenementsPreuve, fichiers, sessionsSignature, verificationsIntegrite, versionsDocuments } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { appliquerOperations } from '@/branchements/moteur-crm'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { ancrerJournal, empreinteAncrage, recapitulerAncrages, verifierAncrages } from '@/signature/serveur/ancrage'
import { rangerDansDocumentation } from '@/branchements/documentation-crm'
import { verifierSignatureJournal } from '@/signature/serveur/cles'
import { stockerFichier } from '@/branchements/documents-crm'
import { creerCode, creerEnveloppe, verifierCode } from '@/signature/serveur/enveloppes'
import { verifierIntegrite } from '@/signature/serveur/integrite'
import { autoriserPurgePreuve, certificatsJournal, empreinteEvenement, formeHachee, lireJournalComplet, supprimerJournal, verifierChaine, verifierChaineListe, verifierChaineSignee } from '@/signature/serveur/journal'
import { signer } from '@/signature/serveur/scellement'
import { preparerClesDeTest, type ClesDeTest } from '@/signature/serveur/test-cles'
import type { Imprimeur } from '@/signature/serveur/types'
import { estDocumentSigne, listerVersions, nouvelleVersion, protegerDocumentSigne } from '@/signature/serveur/versions'
import { construireDossierPreuveComplet, produireDossierPreuveComplet } from '@/signature/serveur/dossier-complet'
import { MARQUE_SIGN, NIVEAU } from '@/signature/contrat-complet'

const disponible = await baseTestDisponible()
const { pool, base } = ouvrirBaseTest()
const P = `lotc-${Date.now().toString(36)}-`
const T0 = Date.UTC(2026, 10, 5, 8, 0, 0)
const ctx = { ip: '203.0.113.11', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15' }
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
let cles: ClesDeTest | null = null
let dossier = ''
let sha = ''
let compteur = 0
const ancragesCrees: number[] = []
/** Message complet d'une erreur PostgreSQL enveloppée par Drizzle (« Failed query » + cause). */
const refusBase = (p: Promise<unknown>): Promise<string> => p.then(() => 'aucune erreur', (e: Error & { cause?: Error }) => `${e.message} | ${e.cause?.message ?? ''}`)
const verificationsCreees: number[] = []
const recapsCrees: string[] = []
/** Dossier racine de la Documentation propre à ce passage (base partagée). */
const RACINE = `${P}Journal de preuve`
/** Nombre d'e-mails « ancrage » en file (activités). */
const mailsAncrage = async (): Promise<number> =>
  (await base.select({ id: elements.id }).from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->'mail'->>'modele' = 'ancrage'`))).length
const lireBiblio = async (collection: string, id: string): Promise<Record<string, unknown> | undefined> =>
  (await base.select({ data: elements.data }).from(elements).where(and(eq(elements.collection, collection), eq(elements.id, id), isNull(elements.supprimeLe))))[0]?.data as Record<string, unknown> | undefined
/** Dossiers créés par ce passage : la racine et ses sous-dossiers. */
async function dossiersDeTest(): Promise<{ id: string; name: string }[]> {
  const racines = (await base.select({ id: elements.id }).from(elements).where(and(eq(elements.collection, 'library.folders'), sql`${elements.data}->>'name' = ${RACINE}`))).map((d) => d.id)
  if (!racines.length) return []
  const liste = await base
    .select({ id: elements.id, data: elements.data })
    .from(elements)
    .where(and(eq(elements.collection, 'library.folders'), or(inArray(elements.id, racines), sql`${elements.data}->>'parent' in ${racines}`)))
  return liste.map((d) => ({ id: d.id, name: String((d.data as Record<string, unknown>).name) }))
}

const imprimeur: Imprimeur & { html: string[] } = {
  html: [],
  async imprimer(html) {
    this.html.push(html)
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    doc.addPage([595, 842]).drawText('Page (test)', { x: 40, y: 800, size: 14, font })
    return Buffer.from(await doc.save())
  },
  async fermer() {},
}

async function pdfDeTest(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([595, 842]).drawText('Devis de test (journal signé)', { x: 40, y: 790, size: 18, font })
  return Buffer.from(await doc.save())
}

async function element(collection: string, id: string, data: Record<string, unknown>, le = T0): Promise<void> {
  await appliquerOperations(base, { appareil: 'test', operations: [{ opId: `${P}op-${compteur++}`, collection, id, champs: data, horloges: Object.fromEntries(Object.keys(data).map((k) => [k, le])), le }] })
}

const enveloppe = (n: string, maintenant = T0) => creerEnveloppe(base, dossier, { documentId: `${P}${n}`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean.test@example.test' }, champs: [{ id: 'f1', type: 'signature', page: 1, x: 10, y: 78, w: 30, h: 8 }], message: 'Merci', fichierOrigSha: sha }, maintenant)

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'journal-signe-stock-'))
  if (!disponible) return
  cles = await preparerClesDeTest(base)
  sha = await stockerFichier(base, dossier, await pdfDeTest(), `${P}orig.pdf`, 'application/pdf', 1)
  await element('settings', 'entreprise', { nom: 'Entreprise Test', email: 'contact@example.test' }, Date.now())
}, 30_000)
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    await supprimerJournal(base, ids)
    if (ids.length) {
      await base.delete(codesSignature).where(inArray(codesSignature.enveloppeId, ids))
      await base.delete(sessionsSignature).where(inArray(sessionsSignature.enveloppeId, ids))
      await base.delete(enveloppes).where(inArray(enveloppes.id, ids))
    }
    await base.transaction(async (tx) => {
      await autoriserPurgePreuve(tx)
      await tx.delete(versionsDocuments).where(like(versionsDocuments.documentId, `${P}%`))
      if (ancragesCrees.length) await tx.delete(ancragesJournal).where(inArray(ancragesJournal.id, ancragesCrees))
    })
    if (verificationsCreees.length) await base.delete(verificationsIntegrite).where(inArray(verificationsIntegrite.id, verificationsCreees))
    const dossiersTest = (await dossiersDeTest()).map((d) => d.id)
    if (dossiersTest.length) {
      await base.delete(elements).where(and(eq(elements.collection, 'library.files'), sql`${elements.data}->>'folder' in ${dossiersTest}`))
      await base.delete(elements).where(and(eq(elements.collection, 'library.folders'), inArray(elements.id, dossiersTest)))
    }
    if (recapsCrees.length) await base.delete(elements).where(and(eq(elements.collection, 'activities'), inArray(elements.id, recapsCrees)))
    await base.delete(elements).where(like(elements.id, `${P}%`))
    await base.delete(fichiers).where(like(fichiers.nom, `${P}%`))
    await cles?.nettoyer()
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
}, 30_000)

describe.skipIf(!disponible)('journal signé (clé journal distincte de la clé de scellement)', () => {
  it('chaque entrée porte une signature RSA-PSS de son empreinte par la clé journal ; chaîne et signatures vérifiées', async () => {
    const e = await enveloppe('a')
    await creerCode(base, e.enveloppeId, ctx, T0 + 1000)
    const journal = await lireJournalComplet(base, e.enveloppeId)
    expect(journal.map((x) => x.type)).toEqual(['envoi', 'code_envoye'])
    for (const x of journal) {
      expect(x.cleJournalId).toBe(cles!.keyIdJournal)
      expect(x.cleJournalId.startsWith('journal-')).toBe(true)
      expect(x.cleJournalId).not.toBe(cles!.keyId)
      expect(verifierSignatureJournal(cles!.journal.certificatPem, x.empreinte, x.signatureJournal)).toBe(true)
      expect(verifierSignatureJournal(cles!.scellement.certificatPem, x.empreinte, x.signatureJournal)).toBe(false) // pas la clé de scellement
      expect(x.details).not.toHaveProperty('_journal')
      expect(empreinteEvenement(formeHachee(x))).toBe(x.empreinte)
    }
    expect(journal[1]!.details?.ua).toBe(ctx.userAgent)
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
    expect(await verifierChaineSignee(base, e.enveloppeId)).toMatchObject({ ok: true, entrees: 2, signees: 2, nonSignees: 0, motifs: [] })
  })

  it('réécriture, suppression et réorganisation détectées même avec une chaîne recalculée (sans la clé journal)', async () => {
    const e = await enveloppe('b')
    await creerCode(base, e.enveloppeId, ctx, T0 + 1000)
    await creerCode(base, e.enveloppeId, ctx, T0 + 2000)
    const journal = await lireJournalComplet(base, e.enveloppeId)
    const certificats = await certificatsJournal(base, journal)
    expect(verifierChaineListe(journal, certificats)).toEqual({ ok: true })
    // Un attaquant réécrit l'entrée 2 et recalcule toutes les empreintes suivantes : la chaîne « tient », pas les signatures.
    const rechainer = (liste: typeof journal) => {
      let precedent = '0'.repeat(64)
      return liste.map((x, i) => {
        const r = { ...x, n: i + 1, precedent }
        r.empreinte = empreinteEvenement(formeHachee(r))
        precedent = r.empreinte
        return r
      })
    }
    const reecrit = rechainer(journal.map((x, i) => (i === 1 ? { ...x, ip: '198.51.100.1' } : x)))
    expect(verifierChaineListe(reecrit, certificats)).toEqual({ ok: false, rupture: 2 })
    const supprime = rechainer(journal.filter((_, i) => i !== 1))
    expect(verifierChaineListe(supprime, certificats)).toEqual({ ok: false, rupture: 2 })
    const reordonne = rechainer([journal[0]!, journal[2]!, journal[1]!])
    expect(verifierChaineListe(reordonne, certificats)).toEqual({ ok: false, rupture: 2 })
    // Clé journal inconnue : rupture aussi.
    expect(verifierChaineListe(journal, new Map())).toEqual({ ok: false, rupture: 1 })
    // Entrée sans signature : chaîne acceptée par verifierChaine (compatibilité), refusée par la vérification stricte.
    const nonSignee = journal.map((x) => ({ ...x, signatureJournal: '', cleJournalId: '' }))
    expect(verifierChaineListe(nonSignee, certificats)).toEqual({ ok: true })
  })

  it('ajout seul : UPDATE et DELETE refusés par la base (déclencheur 0006), suppression possible uniquement en fin de conservation', async () => {
    const e = await enveloppe('c')
    expect(await refusBase(base.update(evenementsPreuve).set({ ip: '198.51.100.9' }).where(eq(evenementsPreuve.enveloppeId, e.enveloppeId)))).toMatch(/ajout seul \(UPDATE refusé\)/)
    expect(await refusBase(base.update(evenementsPreuve).set({ details: { x: 1 } }).where(eq(evenementsPreuve.enveloppeId, e.enveloppeId)))).toMatch(/ajout seul/)
    expect(await refusBase(base.delete(evenementsPreuve).where(eq(evenementsPreuve.enveloppeId, e.enveloppeId)))).toMatch(/ajout seul \(DELETE refusé/)
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
    // Même protection sur versions_documents et ancrages_journal.
    const { version } = await nouvelleVersion(base, `${P}c`, sha, 'test ajout seul', T0)
    expect(await refusBase(base.update(versionsDocuments).set({ motif: 'modifié' }).where(eq(versionsDocuments.id, version.id)))).toMatch(/ajout seul/)
    expect(await refusBase(base.delete(versionsDocuments).where(eq(versionsDocuments.id, version.id)))).toMatch(/ajout seul/)
    // Fin de conservation : suppression explicite, dans une transaction.
    expect(await supprimerJournal(base, [e.enveloppeId])).toBe(1)
    expect(await lireJournalComplet(base, e.enveloppeId)).toEqual([])
  })

  it('versions : toute modification d’un document signé crée une version liée, jamais silencieuse', async () => {
    const docId = `${P}v`
    const e = await enveloppe('v')
    const shaB = await stockerFichier(base, dossier, Buffer.from('%PDF-1.4\n% version B\n'), `${P}b.pdf`, 'application/pdf', 1)
    const v1 = await nouvelleVersion(base, docId, sha, 'première version', T0 + 10)
    expect(v1).toMatchObject({ creee: true, version: { version: 1, versionPrecedente: null, fichierSha: sha } })
    expect(await nouvelleVersion(base, docId, sha, 'même fichier', T0 + 20)).toMatchObject({ creee: false, version: { id: v1.version.id } })
    const v2 = await nouvelleVersion(base, docId, shaB, 'rapport modifié après signature', T0 + 30)
    expect(v2).toMatchObject({ creee: true, version: { version: 2, versionPrecedente: v1.version.id, fichierSha: shaB } })
    expect((await listerVersions(base, docId)).map((v) => v.version)).toEqual([2, 1])
    // Le journal des enveloppes SIGNÉES de ce document reçoit 'nouvelle_version'.
    expect((await lireJournalComplet(base, e.enveloppeId)).map((x) => x.type)).toEqual(['envoi'])
    await base.update(enveloppes).set({ statut: 'signee' }).where(eq(enveloppes.id, e.enveloppeId))
    const shaC = await stockerFichier(base, dossier, Buffer.from('%PDF-1.4\n% version C\n'), `${P}c.pdf`, 'application/pdf', 1)
    await nouvelleVersion(base, docId, shaC, 'nouvelle modification', T0 + 40)
    const journal = await lireJournalComplet(base, e.enveloppeId)
    expect(journal.map((x) => x.type)).toEqual(['envoi', 'nouvelle_version'])
    expect(journal[1]!.details).toMatchObject({ version: 3, versionPrecedente: v2.version.id, fichierSha: shaC })
    expect(estDocumentSigne({ status: 'signé' })).toBe(true)
    expect(estDocumentSigne({ status: 'envoyé' })).toBe(false)
    expect(await protegerDocumentSigne(base, docId, { status: 'envoyé' }, shaB, 'x', T0)).toBe(false)
    expect(await protegerDocumentSigne(base, docId, { status: 'signé' }, shaC, 'x', T0)).toBe(true) // idempotent : pas de 4e version
    expect((await listerVersions(base, docId)).length).toBe(3)
  })

  it('ancrage quotidien : tête signée par la clé journal, fichier immuable rangé dans la Documentation, sans e-mail, entrées « ancrage »', async () => {
    const e = await enveloppe('anc')
    await creerCode(base, e.enveloppeId, ctx, T0 + 1000)
    const mailsAvant = await mailsAncrage()
    const r = await ancrerJournal(base, dossier, { maintenant: T0 + 5000, cleJournal: cles!.journal, seulement: [e.enveloppeId], dossierDocumentation: RACINE })
    expect(r.fait).toBe(true)
    if (!r.fait) return
    ancragesCrees.push(r.ancrage.id)
    expect(r.ancrage.cleJournalId).toBe(cles!.keyIdJournal)
    expect(r.ancrage.nombreEntrees).toBeGreaterThan(0)
    expect(verifierSignatureJournal(cles!.journal.certificatPem, empreinteAncrage(r.ancrage), r.ancrage.signature)).toBe(true)
    expect(r.enveloppes).toBe(1)
    // Plus d'e-mail quotidien.
    expect(r.ancrage.emailActiviteId).toBeNull()
    expect(await mailsAncrage()).toBe(mailsAvant)
    // Rangé dans la Documentation : « <racine> / 2026-11 / Ancrage du 05/11/2026.txt », URL du fichier scellé.
    const url = `/api/files/${r.ancrage.fichierSha}?v=orig`
    const doc = await lireBiblio('library.files', r.documentationId)
    expect(doc).toMatchObject({ name: 'Ancrage du 05/11/2026.txt', url, date: '2026-11-05', ai: 'exclu' })
    const mois = await lireBiblio('library.folders', String(doc!.folder))
    expect(mois).toMatchObject({ name: '2026-11' })
    expect(await lireBiblio('library.folders', String(mois!.parent))).toMatchObject({ name: RACINE, parent: '' })
    // Idempotent : même URL → rien de nouveau ; autre fichier du même mois → mêmes dossiers.
    const encore = await base.transaction((tx) => rangerDansDocumentation(tx, { url, nom: 'x.txt', taille: 1 }, T0 + 9000, RACINE))
    expect(encore).toEqual({ fichierId: r.documentationId, dossierId: doc!.folder, cree: false })
    const autre = await base.transaction((tx) => rangerDansDocumentation(tx, { url: `/api/files/${P}autre?v=orig`, nom: 'Autre.txt', taille: 1 }, T0 + 86_400_000, RACINE))
    expect(autre).toMatchObject({ dossierId: doc!.folder, cree: true })
    expect((await dossiersDeTest()).map((d) => d.name).sort()).toEqual(['2026-11', RACINE])
    // Fichier texte scellé, immuable.
    const [f] = await base.select().from(fichiers).where(eq(fichiers.sha256, r.ancrage.fichierSha!))
    expect(f!.versions).toContain('immuable')
    expect(f!.type).toBe('text/plain')
    const texte = await readFile(cheminFichier(dossier, r.ancrage.fichierSha!), 'utf8')
    expect(texte).toContain(r.ancrage.tete)
    expect(texte).toContain(r.ancrage.signature)
    expect(texte).toContain('horloge NTP')
    expect(texte).not.toMatch(/qualifi/i)
    // Le journal de l'enveloppe porte l'entrée 'ancrage' (signée) ; sans nouvel événement, pas de nouvel ancrage de cette enveloppe.
    const journal = await lireJournalComplet(base, e.enveloppeId)
    expect(journal.map((x) => x.type)).toEqual(['envoi', 'code_envoye', 'ancrage'])
    expect(journal[2]!.details).toMatchObject({ tete: r.ancrage.tete, nombreEntrees: r.ancrage.nombreEntrees })
    expect((await verifierChaineSignee(base, e.enveloppeId)).ok).toBe(true)
    const r2 = await ancrerJournal(base, dossier, { maintenant: T0 + 6000, cleJournal: cles!.journal, seulement: [e.enveloppeId], dossierDocumentation: RACINE })
    if (r2.fait) {
      ancragesCrees.push(r2.ancrage.id)
      expect((await lireJournalComplet(base, e.enveloppeId)).length).toBe(3) // pas concernée : ses seules nouvelles entrées étaient l'ancrage
    } else expect(r2.raison).toBe('rien_de_nouveau')
    // Ancrages (de ce test) cohérents : signature, tête présente, nombre croissant.
    const v = await verifierAncrages(base)
    expect(v.ecarts.filter((x) => ancragesCrees.includes(x.ancrageId))).toEqual([])
    // Ajout seul.
    expect(await refusBase(base.update(ancragesJournal).set({ tete: 'x' }).where(eq(ancragesJournal.id, r.ancrage.id)))).toMatch(/ajout seul/)
  })

  it('récapitulatif des ancrages le 15 et le 1er : lignes de la période, fichiers joints ; pas d’e-mail sans ancrage', async () => {
    /** Ancrage (23 h 30 Paris le jour donné de novembre 2026) après un nouvel événement. */
    const ancrer = async (jour: number) => {
      await enveloppe(`rec${jour}`)
      const r = await ancrerJournal(base, dossier, { maintenant: Date.UTC(2026, 10, jour, 22, 30), cleJournal: cles!.journal, seulement: [], dossierDocumentation: RACINE })
      expect(r.fait).toBe(true)
      if (!r.fait) throw new Error('ancrage non fait')
      ancragesCrees.push(r.ancrage.id)
      return r.ancrage
    }
    const a = await ancrer(3)
    const b = await ancrer(5)
    // Le 15 à 7 h : du 01/11 au 14/11, deux lignes (date · entrées · tête abrégée).
    const r = await recapitulerAncrages(base, { maintenant: Date.UTC(2026, 10, 15, 6, 0), seulementAncrages: [a.id, b.id] })
    expect(r.fait).toBe(true)
    if (!r.fait) return
    recapsCrees.push(r.emailActiviteId)
    expect(r.periode).toEqual({ du: '2026-11-01', au: '2026-11-14', jusqua: b.id })
    expect(r.lignes).toEqual([
      `03/11/2026 · ${a.nombreEntrees} entrée(s) · tête ${a.tete.slice(0, 8)}…${a.tete.slice(-4)}`,
      `05/11/2026 · ${b.nombreEntrees} entrée(s) · tête ${b.tete.slice(0, 8)}…${b.tete.slice(-4)}`,
    ])
    const [act] = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), eq(elements.id, r.emailActiviteId)))
    const data = act!.data as { recapAncrages: unknown; mail: { modele: string; envoi: string; to: string; subject: string; gabarit: { details: string[] }; fichiers: { nom: string; url: string }[] } }
    expect(data.mail).toMatchObject({ modele: 'ancrage', envoi: 'a_envoyer', to: 'contact@example.test', subject: `${MARQUE_SIGN} — récapitulatif des ancrages du 01/11/2026 au 14/11/2026` })
    expect(data.mail.gabarit.details).toEqual(r.lignes)
    expect(data.mail.fichiers.map((f) => f.nom)).toEqual(['Ancrage du 03/11/2026.txt', 'Ancrage du 05/11/2026.txt'])
    expect(data.mail.fichiers[0]!.url).toBe(`/api/files/${a.fichierSha}?v=orig`)
    // Relancé le même jour : rien de nouveau depuis ce récapitulatif → pas d'e-mail.
    expect(await recapitulerAncrages(base, { maintenant: Date.UTC(2026, 10, 15, 6, 5), seulementAncrages: [a.id, b.id] })).toEqual({ fait: false, raison: 'aucun_ancrage' })
    // Le 1er décembre : la période reprend au 15/11 ; seul l'ancrage du 20/11 y figure.
    const c = await ancrer(20)
    const r2 = await recapitulerAncrages(base, { maintenant: Date.UTC(2026, 11, 1, 6, 0), seulementAncrages: [a.id, b.id, c.id] })
    expect(r2.fait).toBe(true)
    if (!r2.fait) return
    recapsCrees.push(r2.emailActiviteId)
    expect(r2.periode).toEqual({ du: '2026-11-15', au: '2026-11-30', jusqua: c.id })
    expect(r2.lignes).toHaveLength(1)
    expect(r2.lignes[0]).toMatch(/^20\/11\/2026 · /)
    // Le 15 décembre, aucun ancrage depuis : pas d'e-mail.
    const mailsAvant = await mailsAncrage()
    expect(await recapitulerAncrages(base, { maintenant: Date.UTC(2026, 11, 15, 6, 0), seulementAncrages: [a.id, b.id, c.id] })).toEqual({ fait: false, raison: 'aucun_ancrage' })
    expect(await mailsAncrage()).toBe(mailsAvant)
    // Les ancrages quotidiens sont rangés sous « <racine> / 2026-11 » (un seul dossier par mois).
    expect((await dossiersDeTest()).map((d) => d.name).sort()).toEqual(['2026-11', RACINE])
  })

  it('intégrité : enveloppe signée intègre, puis écart détecté sur un PDF signé modifié (table, journal, alerte) ; dossier complet', async () => {
    const e = await enveloppe('int')
    const { code } = await creerCode(base, e.enveloppeId, ctx, T0 + 1000)
    const v = await verifierCode(base, e.enveloppeId, code, ctx, T0 + 2000)
    expect(v.ok).toBe(true)
    if (!v.ok) return
    let t = T0 + 3000
    const r = await signer(base, dossier, { enveloppeId: e.enveloppeId, consentement: true, sessionJeton: v.sessionJeton, contexte: ctx, champs: [{ id: 'f1', valeur: PNG_1PX }] }, { imprimeur, maintenant: () => (t += 1000), cles: cles!.scellement })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Fichiers de preuve immuables.
    const [fs] = await base.select().from(fichiers).where(eq(fichiers.sha256, r.fichierSigneSha))
    expect(fs!.versions).toContain('immuable')
    expect((await verifierChaineSignee(base, e.enveloppeId)).ok).toBe(true)

    const ok = await verifierIntegrite(base, dossier, { maintenant: T0 + 60_000, autoritesPem: [cles!.autorite.certificatPem], enveloppeIds: [e.enveloppeId] })
    verificationsCreees.push(ok.id)
    expect(ok.enveloppesVerifiees).toBe(1)
    expect(ok.ecarts.filter((x) => x.enveloppeId === e.enveloppeId)).toEqual([])
    if (ok.emailActiviteId) await base.delete(elements).where(and(eq(elements.collection, 'activities'), eq(elements.id, ok.emailActiviteId)))

    // Dossier de preuve complet (sections) et fichiers immuables.
    const dossierComplet = await construireDossierPreuveComplet(base, e.enveloppeId)
    expect(dossierComplet.niveau).toBe(NIVEAU)
    expect(dossierComplet.document).toMatchObject({ identifiant: r.preuve.id, hashInitial: sha, hashFinal: r.preuve.hashSigned, version: 1 })
    expect(dossierComplet.signataires).toHaveLength(1)
    expect(dossierComplet.signataires[0]!.verifications).toEqual({ email: true, code: true, sms: false, qr: false })
    expect(dossierComplet.signatures[0]).toMatchObject({ origine: 'ordinateur', hashSignature: r.preuve.hashSigned, champs: ['f1'] })
    expect(dossierComplet.technique.ordinateur).toMatchObject({ ip: ctx.ip, userAgent: ctx.userAgent, appareil: 'Ordinateur' })
    expect(dossierComplet.scellement).toMatchObject({ keyId: cles!.keyId, horodatage: `serveur ${MARQUE_SIGN} (horloge NTP)`, seal: r.preuve.seal })
    expect(dossierComplet.journal.every((x) => x.signatureJournal)).toBe(true)
    const produit = await produireDossierPreuveComplet(base, dossier, e.enveloppeId, { imprimeur, maintenant: T0 + 70_000 })
    expect(produit.pieces).toContain(`${r.preuve.id}-journal.json`)
    expect(produit.conservationAns).toBe(10)
    const html = imprimeur.html[imprimeur.html.length - 1]!
    expect(html).toContain('Dossier de preuve')
    expect(html).toContain(NIVEAU)
    expect(html).toContain('article 1367 du Code civil')
    expect(html).not.toMatch(/qualifi/i)
    for (const s of [produit.fichierDossierPdfSha, produit.fichierZipSha]) {
      const [f] = await base.select().from(fichiers).where(eq(fichiers.sha256, s))
      expect(f!.versions).toContain('immuable')
      await base.delete(fichiers).where(eq(fichiers.sha256, s))
    }

    // Un octet du PDF signé est modifié sur le disque : écart (empreinte + PDF), journal, alerte.
    const chemin = cheminFichier(dossier, r.fichierSigneSha)
    const octets = await readFile(chemin)
    octets[300] = octets[300]! ^ 0xff
    await writeFile(chemin, octets)
    const ko = await verifierIntegrite(base, dossier, { maintenant: T0 + 120_000, autoritesPem: [cles!.autorite.certificatPem], enveloppeIds: [e.enveloppeId] })
    verificationsCreees.push(ko.id)
    expect(ko.ok).toBe(false)
    const miens = ko.ecarts.filter((x) => x.enveloppeId === e.enveloppeId)
    expect(miens.map((x) => x.type).sort()).toEqual(['empreinte', 'pdf'])
    expect(miens[0]!.preuveId).toBe(r.preuve.id)
    const [ligne] = await base.select().from(verificationsIntegrite).where(eq(verificationsIntegrite.id, ko.id))
    expect(ligne!.ok).toBe(false)
    expect((ligne!.ecarts as { type: string }[]).some((x) => x.type === 'empreinte')).toBe(true)
    const journal = await lireJournalComplet(base, e.enveloppeId)
    expect(journal[journal.length - 1]!.type).toBe('verification_integrite')
    expect(journal[journal.length - 1]!.details).toMatchObject({ ok: false, verificationId: ko.id })
    expect(ko.emailActiviteId).toBeTruthy()
    const [alerte] = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), eq(elements.id, ko.emailActiviteId!)))
    expect((alerte!.data as { mail: { modele: string; subject: string } }).mail.modele).toBe('integrite')
    expect((alerte!.data as { mail: { subject: string } }).mail.subject).toContain('ALERTE')
    await base.delete(elements).where(and(eq(elements.collection, 'activities'), eq(elements.id, ko.emailActiviteId!)))
    // Hygiène : les fichiers produits par le scellement sont retirés de la table (le dossier temporaire est supprimé).
    await base.delete(fichiers).where(inArray(fichiers.sha256, [r.fichierSigneSha, createHash('sha256').update(octets).digest('hex')]))
    await base.delete(fichiers).where(like(fichiers.nom, `${r.preuve.id}%`))
  }, 30_000)
})
