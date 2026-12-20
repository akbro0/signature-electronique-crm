/**
 * Jetons courts du QR code (table jetons_dessin) sur la base de test : usage unique, expiration, liaison enveloppe + signataire,
 * dépôt du dessin (stocké par empreinte, journal « dessin_valide » avec origine) et lecture par l'ordinateur.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { eq, inArray, like } from 'drizzle-orm'
import { enveloppes, evenementsPreuve, jetonsDessin } from '@/schema'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { QR_VALIDITE_MIN } from '@/signature/contrat-complet'
import {
  consommerJetonDessin,
  creerJetonDessin,
  deposerDessin,
  deposerSaisie,
  depotsDuJeton,
  dessinDuJeton,
  enTeteCookieTelephone,
  etatSessionTelephone,
  genererQr,
  hacherCode,
  lireCookieTelephone,
  lireImageDessin,
  ouvrirSessionTelephone,
  urlDessin,
  verifierJetonDessin,
} from '@/signature/serveur/qr'
import { supprimerJournal } from '@/signature/serveur/journal'

const disponible = await baseTestDisponible()
const P = `qrtest-${Date.now().toString(36)}-`
const { pool, base } = ouvrirBaseTest()
const T0 = Date.UTC(2026, 10, 5, 10, 0, 0)
const ctxTel = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile/15E148 Safari/604.1' }
// PNG 1×1 transparent (en-tête PNG réel) : seul le format compte ici.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

async function enveloppeTest(n: string): Promise<string> {
  const id = `${P}${n}`
  await base.insert(enveloppes).values({
    id,
    documentId: `${P}doc-${n}`,
    compteId: `${P}c`,
    statut: 'code_envoye',
    signataireNom: 'Jean Test',
    signataireEmail: 'jean.test@example.test',
    jetonHash: createHash('sha256').update(id).digest('hex'),
    expireLe: new Date(T0 + 86_400_000),
    champs: [],
    fichierOrigSha: 'f'.repeat(64),
    hashOrig: 'f'.repeat(64),
  })
  return id
}

afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.id, `${P}%`))).map((e) => e.id)
    if (ids.length) {
      await base.delete(jetonsDessin).where(inArray(jetonsDessin.enveloppeId, ids))
      await supprimerJournal(base, ids)
      await base.delete(enveloppes).where(inArray(enveloppes.id, ids))
    }
  }
  await pool.end()
})

describe('QR code : règles sans base', () => {
  it('adresse du QR code et image PNG générée côté serveur', async () => {
    expect(urlDessin('https://espace.example.test/', 'J'.repeat(43), 'c'.repeat(22))).toBe(`https://espace.example.test/signer/${'J'.repeat(43)}/dessin/${'c'.repeat(22)}`)
    expect(urlDessin('https://espace.example.test', 'J'.repeat(43), 'c'.repeat(22), 'paraphe')).toMatch(/\?t=paraphe$/)
    const image = await genererQr('https://espace.example.test/signer/x/dessin/y')
    expect(image.startsWith('data:image/png;base64,')).toBe(true)
    expect(image.length).toBeGreaterThan(500)
  })
})

describe.skipIf(!disponible)('QR code : jetons courts sur la base de test', () => {
  it('usage unique : valide une fois, puis refusé', async () => {
    const env = await enveloppeTest('unique')
    const lien = { enveloppeId: env, signataireId: 'principal' }
    const j = await creerJetonDessin(base, lien, T0)
    expect(j.code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(j.expireLe.getTime()).toBe(T0 + QR_VALIDITE_MIN * 60_000)
    // Le code n'est jamais stocké en clair.
    const [ligne] = await base.select().from(jetonsDessin).where(eq(jetonsDessin.id, j.id))
    expect(ligne?.hash).toBe(hacherCode(j.code))
    expect(JSON.stringify(ligne)).not.toContain(j.code)

    const v = await verifierJetonDessin(base, j.code, lien, T0 + 60_000)
    expect(v.ok).toBe(true)
    expect(await consommerJetonDessin(base, j.id, T0 + 61_000)).toBe(true)
    expect(await consommerJetonDessin(base, j.id, T0 + 62_000)).toBe(false)
    const apres = await verifierJetonDessin(base, j.code, lien, T0 + 63_000)
    expect(apres).toEqual({ ok: false, raison: 'utilise' })
  })

  it('expiration à 10 min et code inconnu', async () => {
    const env = await enveloppeTest('expire')
    const lien = { enveloppeId: env, signataireId: 'principal' }
    const j = await creerJetonDessin(base, lien, T0)
    expect((await verifierJetonDessin(base, j.code, lien, T0 + QR_VALIDITE_MIN * 60_000 - 1)).ok).toBe(true)
    expect(await verifierJetonDessin(base, j.code, lien, T0 + QR_VALIDITE_MIN * 60_000)).toEqual({ ok: false, raison: 'expire' })
    expect(await consommerJetonDessin(base, j.id, T0 + QR_VALIDITE_MIN * 60_000 + 1)).toBe(false)
    expect(await verifierJetonDessin(base, 'x'.repeat(22), lien, T0)).toEqual({ ok: false, raison: 'introuvable' })
    expect(await verifierJetonDessin(base, 'trop-court', lien, T0)).toEqual({ ok: false, raison: 'introuvable' })
  })

  it('lié à l’enveloppe ET au signataire : refusé pour un autre lien', async () => {
    const env = await enveloppeTest('lien')
    const autre = await enveloppeTest('lien2')
    const j = await creerJetonDessin(base, { enveloppeId: env, signataireId: 's1' }, T0)
    expect(await verifierJetonDessin(base, j.code, { enveloppeId: autre, signataireId: 's1' }, T0)).toEqual({ ok: false, raison: 'autre_lien' })
    expect(await verifierJetonDessin(base, j.code, { enveloppeId: env, signataireId: 's2' }, T0)).toEqual({ ok: false, raison: 'autre_lien' })
    expect((await verifierJetonDessin(base, j.code, { enveloppeId: env, signataireId: 's1' }, T0)).ok).toBe(true)
  })

  it('dépôt du dessin : stocké par empreinte, journal « dessin_valide » (origine téléphone, appareil), relu par l’ordinateur', async () => {
    const dossier = await mkdtemp(join(tmpdir(), 'qr-'))
    try {
      const env = await enveloppeTest('dessin')
      const lien = { enveloppeId: env, signataireId: 'principal' }
      const j = await creerJetonDessin(base, lien, T0)
      expect(await dessinDuJeton(base, env, j.id)).toBeNull()
      await consommerJetonDessin(base, j.id, T0 + 1000)
      const { sha } = await deposerDessin(base, dossier, { ...lien, image: PNG, origine: 'telephone', contexte: ctxTel, jetonDessinId: j.id }, T0 + 2000)
      const octets = Buffer.from(PNG.slice('data:image/png;base64,'.length), 'base64')
      expect(sha).toBe(createHash('sha256').update(octets).digest('hex'))
      const d = await dessinDuJeton(base, env, j.id)
      expect(d?.sha).toBe(sha)
      expect(await lireImageDessin(dossier, sha)).toBe(PNG)
      const [ev] = await base.select().from(evenementsPreuve).where(eq(evenementsPreuve.enveloppeId, env))
      expect(ev?.type).toBe('dessin_valide')
      expect(ev?.appareil).toBe('Téléphone')
      expect(ev?.ip).toBe(ctxTel.ip)
      expect(ev?.details).toMatchObject({ origine: 'telephone', signataireId: 'principal', sha, jetonDessin: j.id })
      await expect(deposerDessin(base, dossier, { ...lien, image: 'data:image/png;base64,QUJD', origine: 'ordinateur', contexte: {} })).rejects.toThrow()
    } finally {
      await rm(dossier, { recursive: true, force: true })
    }
  })

  it('QR unique : session téléphone à usage unique, plusieurs dépôts (un « dessin_valide » par paraphe), relus par l’ordinateur', async () => {
    const dossier = await mkdtemp(join(tmpdir(), 'qr-'))
    try {
      const env = await enveloppeTest('session')
      const lien = { enveloppeId: env, signataireId: 'principal' }
      const j = await creerJetonDessin(base, lien, T0)
      const avant = await etatSessionTelephone(base, j.code, lien, null, T0)
      expect(avant).toMatchObject({ ok: true, ouverte: false })
      const session = await ouvrirSessionTelephone(base, (avant as { jeton: Parameters<typeof ouvrirSessionTelephone>[1] }).jeton, ctxTel, T0 + 500)
      expect(session?.secret).toBeTruthy()
      // Un second appareil (sans cookie, ou avec un autre secret) est refusé ; le même téléphone continue.
      expect(await ouvrirSessionTelephone(base, (avant as { jeton: Parameters<typeof ouvrirSessionTelephone>[1] }).jeton, ctxTel, T0 + 600)).toBeNull()
      expect(await etatSessionTelephone(base, j.code, lien, null, T0 + 700)).toEqual({ ok: false, raison: 'utilise' })
      expect(await etatSessionTelephone(base, j.code, lien, { id: j.id, secret: 'x'.repeat(32) }, T0 + 700)).toEqual({ ok: false, raison: 'utilise' })
      const cookie = lireCookieTelephone(enTeteCookieTelephone(j.id, session!.secret, new Date(T0 + 600_000), false).split(';')[0]!, true)
      expect(await etatSessionTelephone(base, j.code, lien, cookie, T0 + 700)).toMatchObject({ ok: true, ouverte: true })
      // Plusieurs dépôts pendant les 10 min : initiales (3 paraphes, un seul dessin), puis la mention.
      await deposerDessin(base, dossier, { ...lien, image: PNG, type: 'paraphe', origine: 'telephone', contexte: ctxTel, jetonDessinId: j.id, champs: ['p1', 'p2', 'p3'] }, T0 + 1000)
      await deposerSaisie(base, { ...lien, champ: 'm3', type: 'mention', libelle: 'Mention', valeur: 'Bon pour accord', contexte: ctxTel, jetonDessinId: j.id }, T0 + 2000)
      const depots = await depotsDuJeton(base, env, j.id)
      expect(depots.map((d) => d.champ)).toEqual(['p1', 'p2', 'p3', 'm3'])
      expect(new Set(depots.slice(0, 3).map((d) => d.sha)).size).toBe(1)
      expect(depots[3]).toMatchObject({ valeur: 'Bon pour accord' })
      expect(await depotsDuJeton(base, env, j.id, depots[2]!.n)).toHaveLength(1)
      const journal = await base.select().from(evenementsPreuve).where(eq(evenementsPreuve.enveloppeId, env))
      const dessins = journal.filter((e) => e.type === 'dessin_valide')
      expect(dessins).toHaveLength(3)
      for (const e of dessins) expect(e.details).toMatchObject({ origine: 'telephone', type: 'paraphe', jetonDessin: j.id })
      expect(JSON.stringify(journal)).not.toContain(session!.secret)
      // Après 10 min : plus de dépôt possible.
      expect(await etatSessionTelephone(base, j.code, lien, cookie, T0 + 11 * 60_000)).toEqual({ ok: false, raison: 'expire' })
    } finally {
      await rm(dossier, { recursive: true, force: true })
    }
  })
})
