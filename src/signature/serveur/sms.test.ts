/**
 * SMS prêt : numéros E.164, fournisseur « aucun » qui refuse proprement, réglage par défaut, service de codes
 * (création, erreur de fournisseur enregistrée, vérification, essais, expiration, journal canal SMS).
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq, like } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codesSms, enveloppes, fichiers, signataires } from '@/schema'
import { baseTestDisponible, ouvrirBaseTest } from '@/branchements/test-base'
import { SMS_CODE_VALIDITE_MIN, SMS_ESSAIS_MAX, type FournisseurSms } from '@/signature/contrat-complet'
import { stockerFichier } from '@/branchements/documents-crm'
import { creerEnveloppe } from '@/signature/serveur/enveloppes'
import { lireJournalComplet, supprimerJournal } from '@/signature/serveur/journal'
import { creerCodeSms, FournisseurSmsAucun, fournisseurSms, lireReglageSms, masquerNumero, normaliserNumero, SmsIndisponible, verifierCodeSms } from '@/signature/serveur/sms'
import { preparerClesDeTest, type ClesDeTest } from '@/signature/serveur/test-cles'

const disponible = await baseTestDisponible()
const { pool, base } = ouvrirBaseTest()
const P = `sms-${Date.now().toString(36)}-`
const T0 = Date.UTC(2026, 10, 5, 12, 0, 0)
let cles: ClesDeTest | null = null
let dossier = ''

beforeAll(async () => {
  dossier = await mkdtemp(join(tmpdir(), 'sms-'))
  if (disponible) cles = await preparerClesDeTest(base)
}, 30_000)
afterAll(async () => {
  if (disponible) {
    const ids = (await base.select({ id: enveloppes.id }).from(enveloppes).where(like(enveloppes.documentId, `${P}%`))).map((e) => e.id)
    await supprimerJournal(base, ids)
    await base.delete(codesSms).where(like(codesSms.signataireId, `${P}%`))
    await base.delete(signataires).where(like(signataires.id, `${P}%`))
    for (const id of ids) await base.delete(enveloppes).where(eq(enveloppes.id, id))
    await base.delete(fichiers).where(like(fichiers.nom, `${P}%`))
    await cles?.nettoyer()
  }
  await pool.end()
  await rm(dossier, { recursive: true, force: true })
}, 30_000)

describe('SMS : règles pures', () => {
  it('normalise les numéros français et internationaux, refuse les autres', () => {
    expect(normaliserNumero('06 12 34 56 78')).toEqual({ ok: true, e164: '+33612345678' })
    expect(normaliserNumero('+33 6 12 34 56 78')).toEqual({ ok: true, e164: '+33612345678' })
    expect(normaliserNumero('0033612345678')).toEqual({ ok: true, e164: '+33612345678' })
    expect(normaliserNumero('+41 79 123 45 67')).toEqual({ ok: true, e164: '+41791234567' })
    expect(normaliserNumero('0012')).toMatchObject({ ok: false })
    expect(normaliserNumero('06 12')).toMatchObject({ ok: false })
    expect(normaliserNumero('')).toMatchObject({ ok: false })
    expect(normaliserNumero('+33 0 12 34 56 78')).toMatchObject({ ok: false })
    expect(masquerNumero('+33612345678')).toBe('+336 •• •• •• 78')
  })

  it('fournisseur « aucun » : refuse l’envoi proprement, valide les numéros ; tout autre nom est refusé ; réglage par défaut', async () => {
    const f = new FournisseurSmsAucun()
    expect(f.nom).toBe('aucun')
    expect(f.verifierNumero('06 12 34 56 78').ok).toBe(true)
    await expect(f.envoyer({ vers: '+33612345678', texte: 'x' })).rejects.toBeInstanceOf(SmsIndisponible)
    await expect(f.envoyer({ vers: '+33612345678', texte: 'x' })).rejects.toThrow(/Aucun fournisseur de SMS/)
    expect(fournisseurSms().nom).toBe('aucun')
    expect(() => fournisseurSms({ fournisseur: 'inconnu' })).toThrow(/non pris en charge/)
    expect(lireReglageSms(undefined, {})).toEqual({ fournisseur: 'aucun', cle: undefined })
    expect(lireReglageSms({ sms: { fournisseur: 'Aucun' } }, { SMS_FOURNISSEUR: 'autre', SMS_CLE: 'k' })).toEqual({ fournisseur: 'aucun', cle: 'k' })
    expect(lireReglageSms({}, { SMS_FOURNISSEUR: 'autre' })).toEqual({ fournisseur: 'autre', cle: undefined })
    expect(SMS_CODE_VALIDITE_MIN).toBe(10)
    expect(SMS_ESSAIS_MAX).toBe(5)
  })
})

describe.skipIf(!disponible)('SMS : service de codes (base de test)', () => {
  it('« aucun » : erreur enregistrée, aucun code envoyé ; avec un fournisseur (double de test) : code, vérification, essais, journal', async () => {
    const sha = await stockerFichier(base, dossier, Buffer.from('%PDF-1.4\n% sms\n'), `${P}o.pdf`, 'application/pdf', 1)
    const env = await creerEnveloppe(base, dossier, { documentId: `${P}d`, compteId: `${P}c`, signataire: { nom: 'Jean Test', email: 'jean@example.test' }, champs: [], message: '', fichierOrigSha: sha }, T0)
    const signataireId = `${P}s`
    await base.insert(signataires).values({ id: signataireId, enveloppeId: env.enveloppeId, type: 'particulier', prenom: 'Jean', nom: 'Test', email: 'jean@example.test', telephone: '06 12 34 56 78', obligatoire: true, statut: 'ouvert', jetonHash: 'y'.repeat(64), expireLe: new Date(T0 + 86_400_000) })

    const refus = await creerCodeSms(base, { signataireId, numero: '06 12 34 56 78' }, T0)
    expect(refus).toMatchObject({ ok: false, raison: 'fournisseur' })
    const [ligne] = await base.select().from(codesSms).where(eq(codesSms.signataireId, signataireId))
    expect(ligne).toMatchObject({ fournisseur: 'aucun', numero: '+33612345678', essais: 0 })
    expect(ligne!.erreur).toMatch(/Aucun fournisseur/)
    expect(ligne!.hash).toHaveLength(64)
    expect(await verifierCodeSms(base, signataireId, '000000', T0 + 1000)).toEqual({ ok: false, raison: 'aucun' })
    expect(await creerCodeSms(base, { signataireId, numero: 'abc' })).toMatchObject({ ok: false, raison: 'numero' })
    expect(await creerCodeSms(base, { signataireId: `${P}inconnu`, numero: '06 12 34 56 78' })).toMatchObject({ ok: false, raison: 'signataire' })
    expect((await lireJournalComplet(base, env.enveloppeId)).map((e) => e.type)).toEqual(['envoi'])

    // Double de test : fournisseur qui « envoie » (capture le texte, sans réseau).
    const envoyes: string[] = []
    const double: FournisseurSms = {
      nom: 'double-de-test',
      async envoyer({ texte }) {
        envoyes.push(texte)
        return { id: 'msg-1' }
      },
      verifierNumero: normaliserNumero,
    }
    const r = await creerCodeSms(base, { signataireId, numero: '06 12 34 56 78', contexte: { ip: '203.0.113.3' } }, T0 + 2000, { fournisseur: double })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.expireLe.getTime()).toBe(T0 + 2000 + SMS_CODE_VALIDITE_MIN * 60_000)
    expect(envoyes).toHaveLength(1)
    expect(envoyes[0]).toContain(r.code!)
    expect(r.code).toMatch(/^\d{6}$/)
    const mauvais = r.code === '000000' ? '000001' : '000000'
    expect(await verifierCodeSms(base, signataireId, mauvais, T0 + 3000)).toEqual({ ok: false, raison: 'incorrect' })
    expect(await verifierCodeSms(base, signataireId, r.code!, T0 + 2000 + SMS_CODE_VALIDITE_MIN * 60_000)).toEqual({ ok: false, raison: 'expire' })
    expect(await verifierCodeSms(base, signataireId, r.code!, T0 + 4000)).toEqual({ ok: true })
    expect(await verifierCodeSms(base, signataireId, r.code!, T0 + 5000)).toEqual({ ok: false, raison: 'aucun' }) // déjà validé
    const [valide] = await base.select().from(codesSms).where(eq(codesSms.id, r.id))
    expect(valide!.valideLe).not.toBeNull()
    expect(valide!.essais).toBe(2)

    // Essais max.
    const r2 = await creerCodeSms(base, { signataireId, numero: '+33612345678' }, T0 + 6000, { fournisseur: double })
    expect(r2.ok).toBe(true)
    for (let i = 1; i <= SMS_ESSAIS_MAX; i++) {
      const x = await verifierCodeSms(base, signataireId, i === 1 ? 'zzzzzz' : '999999', T0 + 6000 + i)
      expect(x).toEqual({ ok: false, raison: i < SMS_ESSAIS_MAX ? 'incorrect' : 'essais' })
    }
    expect(await verifierCodeSms(base, signataireId, (r2 as { code?: string }).code!, T0 + 7000)).toEqual({ ok: false, raison: 'essais' })

    const journal = await lireJournalComplet(base, env.enveloppeId)
    const types = journal.map((e) => e.type)
    expect(types.filter((t) => t === 'code_envoye')).toHaveLength(2)
    expect(types.filter((t) => t === 'code_valide')).toHaveLength(1)
    expect(types.filter((t) => t === 'code_refuse')).toHaveLength(2 + SMS_ESSAIS_MAX + 1)
    const envoye = journal.find((e) => e.type === 'code_envoye')!
    expect(envoye.details).toMatchObject({ canal: 'SMS', destinataire: '+336 •• •• •• 78', fournisseur: 'double-de-test' })
    expect(envoye.signataireId).toBe(signataireId)
    expect(JSON.stringify(journal.map((e) => e.details))).not.toContain(r.code!)
    expect(journal.every((e) => e.signatureJournal)).toBe(true)
  })
})
