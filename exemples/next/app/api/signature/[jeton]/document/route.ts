import { chargerEnveloppe, servirPdf } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** GET /api/signature/[jeton]/document — le PDF à lire (en ligne), uniquement pendant que l'enveloppe est active. */
export async function GET(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  return servirPdf(c.e.fichierOrigSha, c.e.titre, 'inline')
}
