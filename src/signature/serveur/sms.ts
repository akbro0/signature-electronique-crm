/**
 * SMS « prêt à brancher » : interface FournisseurSms du contrat, UNE implémentation « aucun » (refuse
 * proprement : aucun prestataire n'est inventé), service de codes à usage unique (table codes_sms : création,
 * expiration SMS_CODE_VALIDITE_MIN, SMS_ESSAIS_MAX essais, journal, erreurs).
 * Réglage : settings.crm.sms.fournisseur (défaut 'aucun'), variables SMS_FOURNISSEUR / SMS_CLE (.env.exemple).
 * Un fournisseur réel s'ajoutera en implémentant FournisseurSms et en l'enregistrant dans fournisseurSms().
 */
import { createHash, randomInt } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { uuidv7 } from 'uuidv7'
import { codesSms, signataires } from '@/schema'
import { SMS_CODE_VALIDITE_MIN, SMS_ESSAIS_MAX, type FournisseurSms } from '@/signature/contrat-complet'
import { lireSection } from '@/branchements/documents-crm'
import { journaliser, type OptionsJournal } from '@/signature/serveur/journal'
import type { Contexte, Executeur } from '@/signature/serveur/types'
import { MARQUE } from '@/marque'

export class SmsIndisponible extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SmsIndisponible'
  }
}

/** Numéro au format E.164 : France (06…, +33…, 0033…) et international (+ puis 8 à 15 chiffres). Pur. */
export function normaliserNumero(numero: string): { ok: boolean; e164?: string; raison?: string } {
  const brut = (numero ?? '').replace(/[\s.\-()]/g, '')
  if (!brut) return { ok: false, raison: 'Numéro vide.' }
  let n = brut
  if (n.startsWith('00')) n = `+${n.slice(2)}`
  if (/^0[1-9]\d{8}$/.test(n)) n = `+33${n.slice(1)}`
  if (!/^\+[1-9]\d{7,14}$/.test(n)) return { ok: false, raison: 'Numéro invalide (attendu : 06 12 34 56 78 ou +33 6 12 34 56 78).' }
  if (n.startsWith('+33') && !/^\+33[1-9]\d{8}$/.test(n)) return { ok: false, raison: 'Numéro français invalide.' }
  return { ok: true, e164: n }
}

/** Numéro masqué pour le journal et les écrans : « +33 6 •• •• •• 78 ». */
export function masquerNumero(e164: string): string {
  const fin = e164.slice(-2)
  return `${e164.slice(0, 4)} •• •• •• ${fin}`
}

/** Aucun prestataire : refuse tout envoi, mais valide les numéros (le réglage peut être préparé à l'avance). */
export class FournisseurSmsAucun implements FournisseurSms {
  readonly nom = 'aucun' as const
  async envoyer(_entree: { vers: string; texte: string }): Promise<{ id: string }> {
    void _entree
    throw new SmsIndisponible('Aucun fournisseur de SMS configuré : l’envoi de codes par SMS est désactivé (SMS_FOURNISSEUR, ou réglage settings.crm.sms.fournisseur du CRM).')
  }
  verifierNumero(numero: string): { ok: boolean; e164?: string; raison?: string } {
    return normaliserNumero(numero)
  }
}

export type ReglageSms = { fournisseur: string; cle?: string }

/** Réglage effectif : Paramètres (settings.crm.sms.fournisseur), sinon SMS_FOURNISSEUR, sinon 'aucun'. La clé vient de l'environnement seul. */
export function lireReglageSms(crm: Record<string, unknown> | null | undefined, source: Record<string, string | undefined> = process.env): ReglageSms {
  const sms = crm && typeof crm.sms === 'object' && crm.sms ? (crm.sms as Record<string, unknown>) : null
  const depuisParametres = typeof sms?.fournisseur === 'string' ? sms.fournisseur.trim().toLowerCase() : ''
  const fournisseur = depuisParametres || (source.SMS_FOURNISSEUR ?? '').trim().toLowerCase() || 'aucun'
  const cle = (source.SMS_CLE ?? '').trim() || undefined
  return { fournisseur, cle }
}

/** Réglage lu dans les réglages du CRM (settings.crm.sms) et l'environnement. */
export async function lireReglageSmsBase(ex: Executeur, source: Record<string, string | undefined> = process.env): Promise<ReglageSms> {
  return lireReglageSms(await lireSection(ex, 'crm'), source)
}

/** Fournisseur d'après le réglage : seul 'aucun' existe ; tout autre nom est refusé explicitement. */
export function fournisseurSms(reglage: ReglageSms = { fournisseur: 'aucun' }): FournisseurSms {
  if (reglage.fournisseur === 'aucun') return new FournisseurSmsAucun()
  throw new SmsIndisponible(`Fournisseur de SMS « ${reglage.fournisseur} » non pris en charge par cette version.`)
}

const hacher = (id: string, code: string) => createHash('sha256').update(`${id}:${code}`).digest('hex')

export type DemandeCodeSms = { signataireId: string; numero: string; enveloppeId?: string; contexte?: Contexte }
export type ResultatCodeSms = { ok: true; id: string; expireLe: Date; fournisseur: string } | { ok: false; raison: 'numero' | 'fournisseur' | 'signataire'; message: string }

async function enveloppeDuSignataire(ex: Executeur, signataireId: string): Promise<string | null> {
  const [s] = await ex.select({ enveloppeId: signataires.enveloppeId }).from(signataires).where(eq(signataires.id, signataireId)).limit(1)
  return s?.enveloppeId ?? null
}

/**
 * Crée un code SMS (6 chiffres, CSPRNG) pour un signataire et demande son envoi au fournisseur. Le code n'est jamais
 * stocké en clair ni journalisé ; une erreur d'envoi est enregistrée (codes_sms.erreur) et renvoyée.
 */
export async function creerCodeSms(ex: Executeur, d: DemandeCodeSms, maintenant = Date.now(), options: { fournisseur?: FournisseurSms; reglage?: ReglageSms } & OptionsJournal = {}): Promise<ResultatCodeSms & { code?: string }> {
  let fournisseur: FournisseurSms
  try {
    fournisseur = options.fournisseur ?? fournisseurSms(options.reglage)
  } catch (e) {
    return { ok: false, raison: 'fournisseur', message: e instanceof Error ? e.message : String(e) }
  }
  const numero = fournisseur.verifierNumero(d.numero)
  if (!numero.ok || !numero.e164) return { ok: false, raison: 'numero', message: numero.raison ?? 'Numéro invalide.' }
  const enveloppeId = d.enveloppeId ?? (await enveloppeDuSignataire(ex, d.signataireId))
  if (!enveloppeId) return { ok: false, raison: 'signataire', message: 'Signataire inconnu.' }
  const id = uuidv7()
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const expireLe = new Date(maintenant + SMS_CODE_VALIDITE_MIN * 60_000)
  await ex.insert(codesSms).values({ id, signataireId: d.signataireId, numero: numero.e164, hash: hacher(id, code), expireLe, fournisseur: fournisseur.nom, creeLe: new Date(maintenant) })
  try {
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
    await fournisseur.envoyer({ vers: numero.e164, texte: `${MARQUE.nomSign} — votre code de signature : ${code} (valable ${SMS_CODE_VALIDITE_MIN} min). Ne le communiquez à personne.` })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    await ex.update(codesSms).set({ erreur: message.slice(0, 500) }).where(eq(codesSms.id, id))
    return { ok: false, raison: 'fournisseur', message }
  }
  await journaliser(ex, enveloppeId, { type: 'code_envoye', contexte: d.contexte, signataireId: d.signataireId, details: { canal: 'SMS', destinataire: masquerNumero(numero.e164), validiteMin: SMS_CODE_VALIDITE_MIN, fournisseur: fournisseur.nom } }, maintenant, options)
  return { ok: true, id, expireLe, fournisseur: fournisseur.nom, code }
}

export type ResultatVerificationSms = { ok: true } | { ok: false; raison: 'aucun' | 'expire' | 'essais' | 'incorrect' }

/** Vérifie le dernier code SMS d'un signataire (SMS_ESSAIS_MAX essais, expiration) ; journal 'code_valide' / 'code_refuse' (canal SMS). */
export async function verifierCodeSms(ex: Executeur, signataireId: string, code: string, maintenant = Date.now(), contexte?: Contexte, options: OptionsJournal = {}): Promise<ResultatVerificationSms> {
  return ex.transaction(async (tx) => {
    const [c] = await tx.select().from(codesSms).where(eq(codesSms.signataireId, signataireId)).orderBy(sql`${codesSms.creeLe} desc`).limit(1).for('update')
    if (!c || c.valideLe || c.erreur) return { ok: false, raison: 'aucun' }
    const enveloppeId = await enveloppeDuSignataire(tx, signataireId)
    const refuser = async (raison: 'expire' | 'essais' | 'incorrect', essais: number): Promise<ResultatVerificationSms> => {
      if (enveloppeId) await journaliser(tx, enveloppeId, { type: 'code_refuse', contexte, signataireId, details: { canal: 'SMS', motif: raison, essai: essais, essaisMax: SMS_ESSAIS_MAX } }, maintenant, options)
      return { ok: false, raison }
    }
    if (c.expireLe.getTime() <= maintenant) return refuser('expire', c.essais)
    if (c.essais >= SMS_ESSAIS_MAX) return refuser('essais', c.essais)
    const essais = c.essais + 1
    if (hacher(c.id, code.trim()) !== c.hash) {
      await tx.update(codesSms).set({ essais }).where(eq(codesSms.id, c.id))
      return refuser(essais >= SMS_ESSAIS_MAX ? 'essais' : 'incorrect', essais)
    }
    await tx.update(codesSms).set({ essais, valideLe: new Date(maintenant) }).where(eq(codesSms.id, c.id))
    if (enveloppeId) await journaliser(tx, enveloppeId, { type: 'code_valide', contexte, signataireId, details: { canal: 'SMS', chiffres: 6, essais } }, maintenant, options)
    return { ok: true }
  })
}
