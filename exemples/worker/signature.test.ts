/**
 * Tâche « signature » sur la base de test : demande créée une seule fois (idempotence), attente du PDF,
 * e-mail « document à signer » en file (lien avec le jeton, jamais sur le document), annulation et expiration.
 * Envois programmés (02/12/2026) : rien avant sig.programmeLe (ni enveloppe, ni e-mail), échéance renvoyée, envoi ensuite.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, inArray, like, sql } from 'drizzle-orm'
import { elements, enveloppes, signataires as signatairesTable } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { appliquerOperations } from '@/branchements/moteur-crm'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { LIEN_VALIDITE_JOURS } from '@/signature/contrat'
import { lireJournal, supprimerJournal } from '@/signature/serveur/journal'
import { executerSignature, lienSignature } from './signature'
import { delaiRelance, RELANCE_MAX_MS } from './relance'

const disponible = await baseTestDisponible()
const P = `wsig-${Date.now().toString(36)}-`
const { pool, base } = ouvrirBaseTest()
let dossier = ''
let sha = ''
const T0 = Date.UTC(2026, 10, 4, 9, 0, 0)
const ESPACE = 'https://espace.example.test'
let compteur = 0
const opts = (maintenant = T0) => ({ espaceUrl: ESPACE, maintenant: () => maintenant, retenir: (id: string) => id.startsWith(P) })

async function element(collection: string, id: string, data: Record<string, unknown>, le = T0): Promise<void> {
  await appliquerOperations(base, { appareil: 'test', operations: [{ opId: `${P}op-${compteur++}`, collection, id, champs: data, horloges: Object.fromEntries(Object.keys(data).map((k) => [k, le])), le }] })
}
async function lire(collection: string, id: string): Promise<Record<string, unknown>> {
  const [l] = await base.select().from(elements).where(and(eq(elements.collection, collection), eq(elements.id, id)))
  return (l?.data ?? {}) as Record<string, unknown>
}
const sig = (o: Record<string, unknown> = {}) => ({ sentAt: '2026-11-04', viewedAt: '', signedAt: '', email: 'jean.test@example.test', message: 'Merci de signer.', fields: [{ id: 'f1', type: 'signature', page: 1, x: 10, y: 80, w: 30, h: 8 }], ...o })
const doc = (n: string, o: Record<string, unknown> = {}) => ({ id: `${P}${n}`, cid: `${P}c`, kind: 'devis', ref: `DV-2026-${n}`, title: `Devis ${n}`, date: '2026-11-04', amount: 1000, status: 'envoyé', visible: true, url: `/api/files/${sha}?v=orig`, fileName: `DV-2026-${n}.pdf`, sig: sig(), ...o })

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'wsig-stock-'))
  const pdf = Buffer.from('%PDF-1.4\n% test worker signature\n')
  sha = createHash('sha256').update(pdf).digest('hex')
  await mkdir(dirname(cheminFichier(dossier, sha)), { recursive: true })
  await writeFile(cheminFichier(dossier, sha), pdf)
  if (disponible) await element('contacts', `${P}c`, { id: `${P}c`, type: 'client', prenom: 'Jean', nom: 'Test', entreprise: 'Test SARL', email: 'jean.test@example.test' })
})
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    if (ids.length) {
      await supprimerJournal(base, ids)
      await base.delete(signatairesTable).where(inArray(signatairesTable.enveloppeId, ids))
      await base.delete(enveloppes).where(inArray(enveloppes.id, ids))
    }
    await base.delete(elements).where(like(elements.id, `${P}%`))
    await base.delete(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`))
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
})

describe.skipIf(!disponible)('tâche signature (base de test)', () => {
  it('crée l’enveloppe une seule fois, met l’e-mail en file avec le lien, réécrit le document sans le jeton', async () => {
    await element('docs', `${P}a`, doc('a'))
    const b1 = await executerSignature(base, dossier, opts())
    expect(b1.creees).toEqual([`${P}a`])
    expect(b1.erreurs).toEqual([])
    const d = await lire('docs', `${P}a`)
    const s = d.sig as Record<string, unknown>
    expect(typeof s.enveloppeId).toBe('string')
    expect(s.lien).toBe(`${ESPACE}/signer`)
    expect(s.sentAt).toBe('2026-11-04')
    expect(d.status).toBe('envoyé')
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}a`))
    expect(env).toMatchObject({ statut: 'envoyee', signataireNom: 'Jean Test', signataireEmail: 'jean.test@example.test', message: 'Merci de signer.', fichierOrigSha: sha, hashOrig: sha, compteId: `${P}c` })
    expect((env!.champs as unknown[]).length).toBe(1)
    expect((await lireJournal(base, env!.id)).map((e) => e.type)).toEqual(['envoi'])
    // E-mail « document à signer » : lien complet (jeton) uniquement dans l'e-mail ; jamais sur le document.
    const [act] = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`))
    const a = act!.data as Record<string, unknown>
    expect(a).toMatchObject({ type: 'mailauto', text: 'Votre document DV-2026-a à signer en ligne', date: '2026-11-04' })
    const m = a.mail as Record<string, unknown>
    expect(m).toMatchObject({ auto: true, to: 'jean.test@example.test', envoi: 'a_envoyer', modele: 'a_signer', fichiers: [], attachments: [] })
    const lien = /https:\/\/espace\.example\.test\/signer\/([A-Za-z0-9_-]{43})/.exec(String(m.body))
    expect(lien).not.toBeNull()
    expect(createHash('sha256').update(lien![1]!).digest('hex')).toBe(env!.jetonHash)
    expect(String(m.body)).toContain('Merci de signer.')
    expect(JSON.stringify(d)).not.toContain(lien![1])
    expect(lienSignature(`${ESPACE}/`, 'j')).toBe(`${ESPACE}/signer/j`)

    // Idempotence : nouveau passage, puis document réécrit par l'appareil sans enveloppeId (écho) → toujours une seule enveloppe.
    expect((await executerSignature(base, dossier, opts(T0 + 1000))).creees).toEqual([])
    await element('docs', `${P}a`, { sig: sig() }, T0 + 2000)
    expect((await executerSignature(base, dossier, opts(T0 + 3000))).creees).toEqual([])
    expect(await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}a`))).toHaveLength(1)
  })

  it('attend le PDF ; ignore les natures non signables et les documents sans sig', async () => {
    await element('docs', `${P}b`, doc('b', { url: `/api/files/${'f'.repeat(64)}?v=orig` }))
    await element('docs', `${P}b2`, doc('b2', { url: undefined }))
    await element('docs', `${P}b3`, doc('b3', { kind: 'facture' }))
    await element('docs', `${P}b4`, doc('b4', { sig: undefined, status: 'brouillon' }))
    const b = await executerSignature(base, dossier, opts())
    expect(b.enAttente.sort()).toEqual([`${P}b`, `${P}b2`])
    expect(b.creees).toEqual([])
    expect(await base.select().from(enveloppes).where(like(enveloppes.documentId, `${P}b%`))).toHaveLength(0)
    // ESPACE_URL absente : rien n'est créé, erreur explicite.
    await element('docs', `${P}b5`, doc('b5'))
    const sans = await executerSignature(base, dossier, { ...opts(), espaceUrl: '' })
    expect(sans.creees).toEqual([])
    expect(sans.erreurs[0]).toContain('ESPACE_URL')
  })

  it('annule l’enveloppe quand le CRM efface sig, et expire les liens périmés (sig.expire)', async () => {
    await element('docs', `${P}e`, doc('e'))
    await element('docs', `${P}f`, doc('f'))
    expect((await executerSignature(base, dossier, opts())).creees.sort()).toEqual([`${P}b5`, `${P}e`, `${P}f`].sort())
    // Annulation : l'appareil retire sig (document repassé en brouillon).
    await element('docs', `${P}e`, { sig: null, status: 'brouillon' }, T0 + 1000)
    const b = await executerSignature(base, dossier, opts(T0 + 2000))
    const [e] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}e`))
    expect(b.annulees).toEqual([e!.id])
    expect(e!.statut).toBe('annulee')
    expect((await lireJournal(base, e!.id)).map((x) => x.type)).toEqual(['envoi', 'annulation'])
    // Expiration : 31 jours plus tard.
    const b2 = await executerSignature(base, dossier, opts(T0 + (LIEN_VALIDITE_JOURS + 1) * 86_400_000))
    const [f] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}f`))
    expect(b2.expirees).toContain(f!.id)
    expect(f!.statut).toBe('expiree')
    expect((await lire('docs', `${P}f`)).sig).toMatchObject({ enveloppeId: f!.id, expire: true })
    expect(b2.creees).toEqual([])
  })
  it('rappel (sig.relance) : nouveau lien par e-mail, ancien jeton invalidé, relanceTraitee posé, idempotent', async () => {
    await element('docs', `${P}g`, doc('g'))
    expect((await executerSignature(base, dossier, opts())).creees).toContain(`${P}g`)
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}g`))
    const ancienHash = env!.jetonHash
    const sigDoc = (await lire('docs', `${P}g`)).sig as Record<string, unknown>
    await element('docs', `${P}g`, { sig: { ...sigDoc, relance: T0 + 5000 } }, T0 + 5000)
    const b = await executerSignature(base, dossier, opts(T0 + 6000))
    expect(b.relancees).toEqual([`${P}g`])
    const [apres] = await base.select().from(enveloppes).where(eq(enveloppes.id, env!.id))
    expect(apres!.jetonHash).not.toBe(ancienHash)
    expect((await lireJournal(base, env!.id)).map((e) => [e.type, e.details?.relance])).toEqual([['envoi', undefined], ['envoi', true]])
    expect((await lire('docs', `${P}g`)).sig).toMatchObject({ enveloppeId: env!.id, relance: T0 + 5000, relanceTraitee: T0 + 5000 })
    const actes = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`${elements.data}->>'text' like 'Rappel%'`))
    expect(actes).toHaveLength(1)
    const m = (actes[0]!.data as Record<string, unknown>).mail as Record<string, unknown>
    const lien = /\/signer\/([A-Za-z0-9_-]{43})/.exec(String(m.body))
    expect(createHash('sha256').update(lien![1]!).digest('hex')).toBe(apres!.jetonHash)
    expect(m.masquerApresEnvoi).toEqual([lien![1]])
    // Idempotence : même relance au passage suivant → rien.
    expect((await executerSignature(base, dossier, opts(T0 + 7000))).relancees).toEqual([])
  })
  it('plusieurs signataires (sig.signataires) → une ligne et un e-mail par signataire, ordre respecté, relance par signataire', async () => {
    const signataires = [
      { id: 'sgA', type: 'dirigeant', prenom: 'Anne', nom: 'Dupont', societe: 'Test SARL', fonction: 'Gérante', email: 'anne@example.test', qualite: 'signant au nom de la société Test SARL en qualité de Gérante', obligatoire: true },
      { id: 'sgB', type: 'particulier', prenom: 'Bruno', nom: 'Martin', email: 'bruno@example.test', obligatoire: true },
    ]
    const fields = [{ id: 'f1', type: 'signature', page: 1, x: 10, y: 80, w: 30, h: 8, signataireId: 'sgA', obligatoire: true }, { id: 'f2', type: 'signature', page: 1, x: 50, y: 80, w: 30, h: 8, signataireId: 'sgB', obligatoire: true }]
    await element('docs', `${P}m`, doc('m', { sig: sig({ email: '', signataires, fields }) }))
    expect((await executerSignature(base, dossier, opts())).creees).toEqual([`${P}m`])
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}m`))
    expect(env).toMatchObject({ signataireNom: 'Anne Dupont', signataireEmail: 'anne@example.test' })
    const lignes = await base.select().from(signatairesTable).where(eq(signatairesTable.enveloppeId, env!.id))
    expect(lignes.map((l) => l.email).sort()).toEqual(['anne@example.test', 'bruno@example.test'])
    const d = (await lire('docs', `${P}m`)).sig as { signataires: { id: string; email: string; statut: string }[]; email: string }
    expect(d.email).toBe('anne@example.test')
    expect(d.signataires.map((s) => [s.email, s.statut])).toEqual([['anne@example.test', 'en_attente'], ['bruno@example.test', 'en_attente']])
    expect(d.signataires.every((s) => /^[0-9a-f-]{36}$/.test(s.id))).toBe(true)
    expect((env!.champs as { signataireId: string }[]).map((c) => c.signataireId)).toEqual(d.signataires.map((s) => s.id))
    const mails = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`${elements.data}->>'text' = 'Votre document DV-2026-m à signer en ligne'`))
    expect(mails.map((m) => (m.data as { mail: { to: string } }).mail.to).sort()).toEqual(['anne@example.test', 'bruno@example.test'])
    for (const m of mails) {
      const jeton = /\/signer\/([A-Za-z0-9_-]{43})/.exec(String((m.data as { mail: { body: string } }).mail.body))![1]!
      const ligne = lignes.find((l) => l.email === (m.data as { mail: { to: string } }).mail.to)!
      expect(createHash('sha256').update(jeton).digest('hex')).toBe(ligne.jetonHash)
    }
    // Relance : un nouveau lien par signataire qui n'a pas signé.
    await element('docs', `${P}m`, { sig: { ...d, relance: T0 + 5000 } }, T0 + 5000)
    expect((await executerSignature(base, dossier, opts(T0 + 6000))).relancees).toEqual([`${P}m`])
    const rappels = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`${elements.data}->>'text' = 'Rappel : votre document DV-2026-m à signer en ligne'`))
    expect(rappels.map((m) => (m.data as { mail: { to: string } }).mail.to).sort()).toEqual(['anne@example.test', 'bruno@example.test'])
    const apres = await base.select().from(signatairesTable).where(eq(signatairesTable.enveloppeId, env!.id))
    for (const l of apres) expect(lignes.find((x) => x.id === l.id)!.jetonHash).not.toBe(l.jetonHash)
    // Ordre séquentiel : seul le premier reçoit son e-mail à la création.
    await element('docs', `${P}n`, doc('n', { sig: sig({ email: '', signataires: [{ ...signataires[0], ordre: 1 }, { ...signataires[1], ordre: 2 }], fields }) }))
    expect((await executerSignature(base, dossier, opts(T0 + 7000))).creees).toEqual([`${P}n`])
    const mailsN = await base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`${elements.data}->>'text' = 'Votre document DV-2026-n à signer en ligne'`))
    expect(mailsN.map((m) => (m.data as { mail: { to: string } }).mail.to)).toEqual(['anne@example.test'])
  })
  it('envoi programmé (sig.programmeLe) : ni enveloppe ni e-mail avant l’heure, échéance renvoyée, demande créée ensuite', async () => {
    const H = T0 + 10 * 86_400_000
    const H2 = T0 + 20 * 86_400_000
    const mailsDe = async (n: string) => base.select().from(elements).where(and(eq(elements.collection, 'activities'), sql`${elements.data}->>'cid' = ${`${P}c`}`, sql`${elements.data}->>'text' = ${`Votre document DV-2026-${n} à signer en ligne`}`))
    await element('docs', `${P}p`, doc('p', { sig: sig({ programmeLe: new Date(H).toISOString() }) }))
    await element('docs', `${P}p2`, doc('p2', { sig: sig({ programmeLe: new Date(H2).toISOString() }) }))
    // Heure invalide : pas programmé, part tout de suite.
    await element('docs', `${P}p3`, doc('p3', { sig: sig({ programmeLe: 'pas une date' }) }))
    const b = await executerSignature(base, dossier, opts(T0 + 8000))
    expect(b.creees).toEqual([`${P}p3`])
    expect(b.programmees.sort()).toEqual([`${P}p`, `${P}p2`])
    expect(b.prochaineProgrammee).toBe(H)
    // Sans ESPACE_URL : l'échéance est quand même renvoyée (le minuteur du worker reste juste).
    expect((await executerSignature(base, dossier, { ...opts(T0 + 9000), espaceUrl: '' })).prochaineProgrammee).toBe(H)
    expect(await base.select().from(enveloppes).where(inArray(enveloppes.documentId, [`${P}p`, `${P}p2`]))).toHaveLength(0)
    expect(await mailsDe('p')).toHaveLength(0)
    expect((await lire('docs', `${P}p`)).sig).not.toHaveProperty('enveloppeId')
    // Une minute avant : toujours rien.
    expect((await executerSignature(base, dossier, opts(H - 60_000))).creees).toEqual([])
    // L'heure passée : enveloppe et e-mail ; lien valable à compter de l'envoi réel ; l'autre attend encore.
    const b2 = await executerSignature(base, dossier, opts(H + 1000))
    expect(b2.creees).toEqual([`${P}p`])
    expect(b2.programmees).toEqual([`${P}p2`])
    expect(b2.prochaineProgrammee).toBe(H2)
    const [env] = await base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}p`))
    expect(env!.expireLe.getTime()).toBe(H + 1000 + LIEN_VALIDITE_JOURS * 86_400_000)
    expect(await mailsDe('p')).toHaveLength(1)
    // Heure retirée par le CRM (« Envoyer maintenant ») : part au passage suivant.
    const s2 = (await lire('docs', `${P}p2`)).sig as Record<string, unknown>
    await element('docs', `${P}p2`, { sig: { ...s2, programmeLe: undefined } }, H + 2000)
    const b3 = await executerSignature(base, dossier, opts(H + 3000))
    expect(b3.creees).toEqual([`${P}p2`])
    expect(b3.prochaineProgrammee).toBeNull()
  })
  it('envoi programmé annulé, reprogrammé ou envoyé maintenant depuis le CRM ; geste arrivé après la création de la demande : jamais deux demandes', async () => {
    const H = T0 + 40 * 86_400_000
    const H2 = H + 86_400_000
    const iso = (t: number) => new Date(t).toISOString()
    const prog = (n: string, t: number) => element('docs', `${P}${n}`, doc(n, { sig: sig({ programmeLe: iso(t), statutAvant: 'brouillon' }) }), H - 3_600_000)
    const enveloppesDe = (n: string) => base.select().from(enveloppes).where(eq(enveloppes.documentId, `${P}${n}`))
    for (const n of ['g1', 'g2', 'g4', 'g5', 'g6']) await prog(n, H)
    await prog('g3', H2)
    // « Annuler l'envoi » (avant l'heure) : sig retiré, état d'avant.
    await element('docs', `${P}g1`, { sig: null, status: 'brouillon' }, H - 600_000)
    // « Changer l'heure » : le lendemain.
    const s2 = (await lire('docs', `${P}g2`)).sig as Record<string, unknown>
    await element('docs', `${P}g2`, { sig: { ...s2, programmeLe: iso(H2), sentAt: '2026-12-15' } }, H - 600_000)
    // « Envoyer maintenant » : l'heure prévue devient l'instant du geste.
    const s3 = (await lire('docs', `${P}g3`)).sig as Record<string, unknown>
    await element('docs', `${P}g3`, { sig: { ...s3, programmeLe: iso(H - 500_000) } }, H - 500_000)
    const b = await executerSignature(base, dossier, opts(H - 400_000))
    expect(b.creees).toEqual([`${P}g3`])
    expect(b.programmees).toEqual(expect.arrayContaining([`${P}g2`, `${P}g4`, `${P}g5`, `${P}g6`]))
    expect(b.programmees).not.toContain(`${P}g1`)
    // À l'heure d'origine : g4, g5, g6 partent ; g1 (annulé) jamais ; g2 attend sa nouvelle heure.
    const b2 = await executerSignature(base, dossier, opts(H + 1000))
    expect(b2.creees.sort()).toEqual([`${P}g4`, `${P}g5`, `${P}g6`].sort())
    expect(b2.programmees).toContain(`${P}g2`)
    expect(await enveloppesDe('g1')).toHaveLength(0)
    expect(await enveloppesDe('g2')).toHaveLength(0)
    // Course : l'annulation de l'utilisateur (faite avant l'heure, horloge plus ancienne) arrive APRÈS la création de la demande.
    // Le sig du serveur (plus récent) est gardé, l'état d'avant s'applique : la demande est annulée, jamais recréée.
    await element('docs', `${P}g4`, { sig: null, status: 'brouillon' }, H - 120_000)
    // Même course, horloge de l'appareil en avance : sig retiré, demande annulée aussi.
    await element('docs', `${P}g5`, { sig: null, status: 'brouillon' }, H + 3000)
    // « Changer l'heure » arrivé trop tard (horloge plus ancienne) : sans effet, la demande déjà partie reste la seule.
    const s6 = (await lire('docs', `${P}g6`)).sig as Record<string, unknown>
    await element('docs', `${P}g6`, { sig: { ...s6, enveloppeId: undefined, programmeLe: iso(H2) } }, H - 120_000)
    const b3 = await executerSignature(base, dossier, opts(H + 5000))
    const [e4] = await enveloppesDe('g4')
    const [e5] = await enveloppesDe('g5')
    expect(b3.annulees.sort()).toEqual([e4!.id, e5!.id].sort())
    expect(e4!.statut).toBe('annulee')
    expect(e5!.statut).toBe('annulee')
    expect((await lire('docs', `${P}g4`)).status).toBe('brouillon')
    expect((await lire('docs', `${P}g6`)).sig).toMatchObject({ enveloppeId: (await enveloppesDe('g6'))[0]!.id })
    // Nouvelle heure de g2 : sa demande part ; aucune seconde demande nulle part.
    const b4 = await executerSignature(base, dossier, opts(H2 + 1000))
    expect(b4.creees).toEqual([`${P}g2`])
    for (const n of ['g2', 'g3', 'g4', 'g5', 'g6']) expect(await enveloppesDe(n)).toHaveLength(1)
    expect(await enveloppesDe('g1')).toHaveLength(0)
  })
})

describe('minuteur de relance (envois programmés)', () => {
  it('1 s au moins, l’échéance + 0,5 s sinon, 1 h au plus (setTimeout déborde au-delà de ~24,8 jours)', () => {
    const t = 1_000_000
    expect(delaiRelance(t - 5000, t)).toBe(1000)
    expect(delaiRelance(t + 10_000, t)).toBe(10_500)
    expect(delaiRelance(t + 30 * 86_400_000, t)).toBe(RELANCE_MAX_MS)
  })
})
