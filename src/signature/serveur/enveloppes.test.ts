/**
 * Enveloppes sur la base de test : jeton (haché, expiration, réutilisation refusée), codes (expiré, 6e essai refusé,
 * usage unique), sessions, journal chaîné en base (entrée modifiée détectée).
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, inArray, like } from 'drizzle-orm'
import { codesSignature, enveloppes, evenementsPreuve, sessionsSignature } from '@/schema'
import { cheminFichier } from '@/branchements/stockage'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { CODE_ESSAIS_MAX, CODE_VALIDITE_MIN, LIEN_VALIDITE_JOURS } from '@/signature/contrat'
import { annuler, creerCode, creerEnveloppe, expirer, lireParJeton, marquerOuverte, refuser, verifierCode, verifierSession, type EntreeEnveloppe } from '@/signature/serveur/enveloppes'
import { lireJournal, supprimerJournal, verifierChaine, verifierChaineListe } from '@/signature/serveur/journal'

const disponible = await baseTestDisponible()
const P = `envtest-${Date.now().toString(36)}-`
const { pool, base } = ouvrirBaseTest()
let dossier = ''
let sha = ''
const T0 = Date.UTC(2026, 10, 4, 10, 0, 0)
const ctx = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile/15E148 Safari/604.1' }
const entree = (n: string): EntreeEnveloppe => ({ documentId: `${P}${n}`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean.test@example.test' }, champs: [{ id: 'f1', type: 'signature', page: 1, x: 10, y: 80, w: 30, h: 10 }], message: 'Merci', fichierOrigSha: sha })

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'sign-stock-'))
  const pdf = Buffer.from('%PDF-1.4\n% test enveloppes\n')
  sha = createHash('sha256').update(pdf).digest('hex')
  await mkdir(dirname(cheminFichier(dossier, sha)), { recursive: true })
  await writeFile(cheminFichier(dossier, sha), pdf)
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
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
})

describe.skipIf(!disponible)('enveloppes (base de test)', () => {
  it('jeton haché, lisible une fois créé, expiré après LIEN_VALIDITE_JOURS, refusé une fois l’enveloppe terminée', async () => {
    const e = await creerEnveloppe(base, dossier, entree('a'), T0)
    expect(e.jeton).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(e.hashOrig).toBe(sha)
    const [ligne] = await base.select().from(enveloppes).where(eq(enveloppes.id, e.enveloppeId))
    expect(ligne!.jetonHash).not.toContain(e.jeton)
    expect(ligne!.jetonHash).toBe(createHash('sha256').update(e.jeton).digest('hex'))
    expect(ligne!.expireLe.getTime()).toBe(T0 + LIEN_VALIDITE_JOURS * 86_400_000)

    expect((await lireParJeton(base, e.jeton, T0 + 1000)).ok).toBe(true)
    expect(await lireParJeton(base, 'x'.repeat(43), T0)).toEqual({ ok: false, raison: 'introuvable' })
    expect(await lireParJeton(base, 'pas-un-jeton', T0)).toEqual({ ok: false, raison: 'introuvable' })
    expect((await lireParJeton(base, e.jeton, T0 + LIEN_VALIDITE_JOURS * 86_400_000 + 1)).ok).toBe(false)
    expect(await lireParJeton(base, e.jeton, T0 + LIEN_VALIDITE_JOURS * 86_400_000 + 1)).toMatchObject({ raison: 'expiree' })

    await marquerOuverte(base, e.enveloppeId, ctx, T0 + 2000)
    await marquerOuverte(base, e.enveloppeId, ctx, T0 + 3000) // une seule fois
    expect(await refuser(base, e.enveloppeId, ctx, 'Pas d’accord', T0 + 4000)).toBe(true)
    expect(await lireParJeton(base, e.jeton, T0 + 5000)).toEqual({ ok: false, raison: 'terminee', statut: 'refusee' })
    expect(await refuser(base, e.enveloppeId, ctx, '', T0 + 6000)).toBe(false)
    const journal = await lireJournal(base, e.enveloppeId)
    expect(journal.map((x) => x.type)).toEqual(['envoi', 'ouverture', 'refus'])
    expect(journal[1]).toMatchObject({ ip: '203.0.113.7', appareil: 'Téléphone', os: 'iOS 18', navigateur: 'Safari Mobile 18' })
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
  })

  it('code : expiré refusé, 6e essai refusé même s’il est juste, usage unique, session de 15 min', async () => {
    const e = await creerEnveloppe(base, dossier, entree('b'), T0)
    const { code } = await creerCode(base, e.enveloppeId, ctx, T0)
    expect(code).toMatch(/^\d{6}$/)
    const [stocke] = await base.select().from(codesSignature).where(eq(codesSignature.enveloppeId, e.enveloppeId))
    expect(stocke!.hash).not.toContain(code)
    // Expiré
    expect(await verifierCode(base, e.enveloppeId, code, ctx, T0 + CODE_VALIDITE_MIN * 60_000 + 1)).toMatchObject({ ok: false, raison: 'expire' })
    // Nouveau code : 5 mauvais essais puis le bon → bloqué
    const { code: code2 } = await creerCode(base, e.enveloppeId, ctx, T0 + 1000)
    const faux = code2 === '000000' ? '111111' : '000000'
    for (let i = 1; i <= CODE_ESSAIS_MAX; i++) {
      expect(await verifierCode(base, e.enveloppeId, faux, ctx, T0 + 2000 + i)).toEqual({ ok: false, raison: 'incorrect', essaisRestants: CODE_ESSAIS_MAX - i })
    }
    expect(await verifierCode(base, e.enveloppeId, code2, ctx, T0 + 3000)).toMatchObject({ ok: false, raison: 'bloque', essaisRestants: 0 })
    // Troisième code : accepté une seule fois
    const { code: code3 } = await creerCode(base, e.enveloppeId, ctx, T0 + 4000)
    const r = await verifierCode(base, e.enveloppeId, ` ${code3.slice(0, 3)} ${code3.slice(3)} `, ctx, T0 + 5000)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.essais).toBe(1)
    expect(await verifierCode(base, e.enveloppeId, code3, ctx, T0 + 6000)).toMatchObject({ ok: false, raison: 'absent' })
    expect(await verifierSession(base, e.enveloppeId, r.sessionJeton, T0 + 6000)).toBe(true)
    expect(await verifierSession(base, e.enveloppeId, r.sessionJeton, T0 + 5000 + 15 * 60_000 + 1)).toBe(false)
    expect(await verifierSession(base, `${e.enveloppeId}x`, r.sessionJeton, T0 + 6000)).toBe(false)
    const types = (await lireJournal(base, e.enveloppeId)).map((x) => x.type)
    expect(types.filter((t) => t === 'code_refuse')).toHaveLength(CODE_ESSAIS_MAX + 3)
    expect(types.filter((t) => t === 'code_valide')).toHaveLength(1)
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
  })

  it('journal en base : une entrée ne peut pas être modifiée après coup (ajout seul, migration 0006) ; une entrée réécrite rompt la chaîne', async () => {
    const e = await creerEnveloppe(base, dossier, entree('c'), T0)
    await marquerOuverte(base, e.enveloppeId, ctx, T0 + 1000)
    await creerCode(base, e.enveloppeId, ctx, T0 + 2000)
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
    const refus = await base
      .update(evenementsPreuve)
      .set({ ip: '198.51.100.9' })
      .where(and(eq(evenementsPreuve.enveloppeId, e.enveloppeId), eq(evenementsPreuve.n, 2)))
      .then(() => '', (err: Error & { cause?: Error }) => `${err.message} ${err.cause?.message ?? ''}`)
    expect(refus).toMatch(/ajout seul/)
    expect(await verifierChaine(base, e.enveloppeId)).toEqual({ ok: true })
    const journal = await lireJournal(base, e.enveloppeId)
    journal[1] = { ...journal[1]!, ip: '198.51.100.9' }
    expect(verifierChaineListe(journal)).toEqual({ ok: false, rupture: 2 })
  })

  it('expiration et annulation', async () => {
    const e = await creerEnveloppe(base, dossier, entree('d'), T0)
    const f = await creerEnveloppe(base, dossier, entree('e'), T0)
    const expirees = await expirer(base, T0 + (LIEN_VALIDITE_JOURS + 1) * 86_400_000, (id) => id.startsWith(P))
    expect(expirees.map((x) => x.id)).toContain(e.enveloppeId)
    expect(await lireParJeton(base, e.jeton, T0)).toMatchObject({ ok: false, raison: 'expiree' })
    expect(await annuler(base, e.enveloppeId, 'test', T0)).toBe(false) // déjà expirée
    expect(await annuler(base, f.enveloppeId, 'test', T0)).toBe(false)
    const g = await creerEnveloppe(base, dossier, entree('f'), T0 + 10)
    expect(await annuler(base, g.enveloppeId, 'test', T0 + 20)).toBe(true)
    expect(await lireParJeton(base, g.jeton, T0 + 30)).toEqual({ ok: false, raison: 'terminee', statut: 'annulee' })
  })
})
