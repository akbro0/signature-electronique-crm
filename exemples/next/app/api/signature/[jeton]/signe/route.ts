import { erreur } from '@/branchements/http'
import { chargerEnveloppe, servirPdf } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** GET /api/signature/[jeton]/signe — le PDF signé, après signature seulement (téléchargement). */
export async function GET(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params, { active: false })
  if (!c.ok) return c.reponse
  if (c.e.statut !== 'signee' || !c.e.fichierSigneSha) return erreur(409, 'non_signe', "Ce document n'est pas encore signé.")
  return servirPdf(c.e.fichierSigneSha, `${c.e.titre}-signe`, 'attachment')
}
