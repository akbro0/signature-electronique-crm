import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { erreur, json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { jetonsDessin } from '@/schema'
import { CODE_DESSIN_FORMAT, dessinValide, IMAGE_MAX } from '@/signature/regles/signature'
import { env } from '@/branchements/env'
import { dossierStockage } from '@/branchements/stockage'
import { analyserUserAgent, verifierSessionSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, gardeEspace, jetonSchema, lireCookieSession, lireJson, lireLienSignataire, MESSAGE_DEJA_SIGNE, MESSAGE_PAS_SON_TOUR, messageInactif } from '@/signature/serveur/http'
import { deposerDessin, depotsDuJeton, hacherCode, idDessin, lireImageDessin } from '@/signature/serveur/qr'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Dessin PNG (data URL) : 200 Ko d'image, 400 Ko de JSON au plus. */
const CORPS_MAX = 400_000
const corpsSchema = z.object({
  image: z.string().max(IMAGE_MAX).refine(dessinValide, { error: 'Dessinez votre signature avant de valider.' }),
  type: z.enum(['signature', 'paraphe']).default('signature'),
})

/**
 * GET /api/signature/[jeton]/dessin?code=…&depuis=n — l'ordinateur suit EN DIRECT ce que le téléphone remplit (QR code
 * unique) : sondage court (1,5 s, côté client). Réponse { connecte, fin?, dernier, depots: [{ champs, valeur }] } : les
 * dépôts postérieurs à l'événement n° `depuis` (dessins relus par empreinte, saisies au clavier), chacun à appliquer à
 * ses champs. Session de signature requise. Pas de limite par adresse IP (sondage légitime pendant 10 min au plus) :
 * l'hôte, le format du jeton, le lien actif, la session et l'appartenance du code sont vérifiés à chaque appel.
 */
export async function GET(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const garde = gardeEspace(req)
  if (garde) return garde
  const r = jetonSchema.safeParse((await ctx.params).jeton)
  if (!r.success) return erreur(404, 'lien_invalide', 'Ce lien de signature est invalide.')
  const lien = await lireLienSignataire(r.data)
  if (!lien) return erreur(404, 'lien_invalide', 'Ce lien de signature est invalide.')
  const { e, s } = lien
  if (!lien.lecture.ok) {
    if (lien.lecture.raison === 'pas_son_tour') return erreur(409, 'pas_son_tour', MESSAGE_PAS_SON_TOUR)
    return erreur(410, lien.lecture.raison === 'deja_signe' ? 'deja_signe' : 'lien_expire', lien.lecture.raison === 'deja_signe' ? MESSAGE_DEJA_SIGNE : messageInactif(e, s))
  }
  const sessionJeton = lireCookieSession(req)
  if (!sessionJeton || !(await verifierSessionSignataire(db(), e.id, s.id, sessionJeton))) return erreur(401, 'session_absente', 'Vérifiez votre code avant de signer.')
  const params = new URL(req.url).searchParams
  const code = params.get('code') ?? ''
  if (!CODE_DESSIN_FORMAT.test(code)) return erreur(400, 'entree_invalide', 'Code invalide.')
  const depuis = Math.max(0, Math.min(Number.parseInt(params.get('depuis') ?? '0', 10) || 0, 2_147_483_647))
  const [j] = await db().select().from(jetonsDessin).where(eq(jetonsDessin.hash, hacherCode(code))).limit(1)
  if (!j || j.enveloppeId !== e.id || j.signataireId !== idDessin(s)) return erreur(404, 'code_inconnu', 'Code inconnu pour ce document.')

  // Dépôts du téléphone (seulement les champs de CE signataire), regroupés par valeur identique consécutive.
  const siens = new Set(lien.champs.map((c) => c.id))
  const images = new Map<string, string | null>()
  const depots: { champs: string[]; valeur: string }[] = []
  let dernier = depuis
  if (j.utiliseLe) {
    for (const d of await depotsDuJeton(db(), e.id, j.id, depuis)) {
      dernier = Math.max(dernier, d.n)
      if (!siens.has(d.champ)) continue
      let valeur = d.valeur
      if (d.sha) {
        if (!images.has(d.sha)) images.set(d.sha, await lireImageDessin(dossierStockage(env().STORAGE_DIR), d.sha))
        valeur = images.get(d.sha) ?? undefined
      }
      if (valeur === undefined) continue
      const precedent = depots[depots.length - 1]
      if (precedent && precedent.valeur === valeur) precedent.champs.push(d.champ)
      else depots.push({ champs: [d.champ], valeur })
    }
  }
  const expire = j.expireLe.getTime() <= Date.now()
  return json({ connecte: !!j.utiliseLe, dernier, depots, ...(expire ? { fin: 'expire' } : {}) })
}

/**
 * POST /api/signature/[jeton]/dessin { image, type } — dessin fait DIRECTEMENT sur l'appareil du signataire (souris ou
 * pavé tactile sur ordinateur, tracé manuscrit sur téléphone) : stocké une fois par empreinte, puis UN « dessin_valide » par champ
 * du même type du signataire (les initiales dessinées une fois remplissent tous ses paraphes). Session requise.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  const sessionJeton = lireCookieSession(req)
  if (!sessionJeton || !(await verifierSessionSignataire(db(), e.id, s.id, sessionJeton))) return erreur(401, 'session_absente', 'Vérifiez votre code avant de signer.')
  const corps = await lireJson(req, corpsSchema, CORPS_MAX)
  if (!corps.ok) return corps.reponse
  const ctxReq = contexte(req)
  const appareil = analyserUserAgent(ctxReq.userAgent ?? '').appareil
  const champs = c.champs.filter((ch) => ch.type === corps.data.type).map((ch) => ch.id)
  const { sha } = await deposerDessin(db(), dossierStockage(env().STORAGE_DIR), {
    enveloppeId: e.id,
    signataireId: idDessin(s),
    image: corps.data.image,
    type: corps.data.type,
    origine: appareil === 'Ordinateur' ? 'ordinateur' : 'telephone',
    contexte: ctxReq,
    champs,
  })
  return json({ ok: true, sha, champs })
}
