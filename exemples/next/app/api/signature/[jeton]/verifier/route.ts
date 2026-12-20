import { z } from 'zod'
import { erreur, json, lireCorps, reponseTropDEssais } from '@/branchements/http'
import { db } from '@/branchements/base'
import { CODE_ESSAIS_MAX } from '@/signature/contrat'
import { verifierCodeSignataire } from '@/signature/serveur'
import { blocageCode, chargerEnveloppe, contexte, echecCode, enTeteCookieSession } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const corpsSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Saisissez les 6 chiffres du code.') })

/**
 * POST /api/signature/[jeton]/verifier { code } → session de signature courte (cookie HttpOnly limité à ce lien,
 * portant le jeton de session du moteur, propre à ce signataire). Le moteur compte les essais (CODE_ESSAIS_MAX) et
 * journalise chaque refus ; la limite de débit par signataire est un garde-fou supplémentaire (429).
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s, jeton } = c
  const blocage = await blocageCode(e.id, s)
  if (blocage > 0) return reponseTropDEssais(blocage)
  const corps = await lireCorps(req, corpsSchema)
  if (!corps.ok) return corps.reponse

  const r = await verifierCodeSignataire(db(), e, s, corps.data.code, contexte(req))
  if (!r.ok) {
    if (r.raison === 'absent') return erreur(409, 'code_absent', "Demandez d'abord un code par e-mail.")
    if (r.raison === 'expire') return erreur(410, 'code_expire', 'Ce code a expiré. Demandez un nouveau code.')
    const d = await echecCode(e.id, s)
    if (r.raison === 'bloque' || !d.autorise) return reponseTropDEssais(Math.max(d.reessayerDansSec, 1))
    const restants = Math.max(0, Math.min(r.essaisRestants, CODE_ESSAIS_MAX - d.etat.compte))
    return erreur(401, 'code_refuse', `Code incorrect. Il vous reste ${restants} essai${restants > 1 ? 's' : ''}.`, { essaisRestants: restants })
  }
  const reponse = json({ ok: true, expireLe: r.expireLe.toISOString() })
  reponse.headers.append('Set-Cookie', enTeteCookieSession(jeton, r.sessionJeton, r.expireLe))
  return reponse
}
