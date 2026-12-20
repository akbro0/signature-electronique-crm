import { z } from 'zod'
import { erreur, json, reponseTropDEssais } from '@/branchements/http'
import { db } from '@/branchements/base'
import type { RegleLimite } from '@/branchements/limite-debit'
import { env } from '@/branchements/env'
import { verifierLimite } from '@/branchements/limite-debit'
import { QR_VALIDITE_MIN } from '@/signature/contrat-complet'
import { journaliser, verifierSessionSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, lireCookieSession, lireJson } from '@/signature/serveur/http'
import { creerJetonDessin, genererQr, idDessin, urlDessin } from '@/signature/serveur/qr'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** 10 QR codes par heure et par enveloppe. */
const LIMITE_QR: RegleLimite = { max: 10, fenetreSec: 60 * 60, blocageSec: 60 * 60 }
/** Corps vide : le QR code est UNIQUE et couvre tous les encadrés du signataire (l'ancien `type` est toléré, ignoré). */
const corpsSchema = z.object({ type: z.enum(['signature', 'paraphe']).optional() })

/**
 * POST /api/signature/[jeton]/qr — QR code UNIQUE, recommandé sur ordinateur (session de signature requise : code
 * vérifié). Crée un jeton court (10 min, lié enveloppe + signataire) qui ouvre sur le téléphone UNE page avec TOUS les
 * encadrés du signataire ; journalise « qr_cree » (origine ordinateur) et renvoie l'image PNG du QR code (générée côté
 * serveur) ainsi que l'adresse qu'il contient. La signature à la souris reste possible.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  const sessionJeton = lireCookieSession(req)
  if (!sessionJeton || !(await verifierSessionSignataire(db(), e.id, s.id, sessionJeton))) return erreur(401, 'session_absente', 'Vérifiez votre code avant de signer.')
  const corps = await lireJson(req, corpsSchema)
  if (!corps.ok) return corps.reponse
  const d = await verifierLimite(`signature-qr:${e.id}:${idDessin(s)}`, LIMITE_QR)
  if (!d.autorise) return reponseTropDEssais(d.reessayerDansSec)
  const { id, code, expireLe } = await creerJetonDessin(db(), { enveloppeId: e.id, signataireId: idDessin(s) })
  await journaliser(db(), e.id, { type: 'qr_cree', signataireId: idDessin(s), origine: 'ordinateur', contexte: contexte(req), details: { jetonDessin: id, champs: c.champs.length } })
  const url = urlDessin(env().ESPACE_URL, c.jeton, code)
  return json({ ok: true, image: await genererQr(url), url, code, expireLe: expireLe.toISOString(), validiteMin: QR_VALIDITE_MIN })
}
