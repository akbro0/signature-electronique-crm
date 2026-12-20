import { json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { lectureCompleteSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** POST /api/signature/[jeton]/lecture — toutes les pages ont été vues par ce signataire ; journal « lecture_complete » (une fois par signataire). */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  if (!c.s.lectureCompleteLe) await lectureCompleteSignataire(db(), c.e, c.s, contexte(req))
  return json({ ok: true })
}
