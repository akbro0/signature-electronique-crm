import { json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { masquerEmail, qualiteSignataire } from '@/signature/regles/signature'
import { ouvrirSignataire, versSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, nomDuSignataire } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * POST /api/signature/[jeton]/ouvrir → informations du document pour la page de signature de CE signataire (ses champs) ;
 * journal « ouverture » (première fois, par signataire).
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  await ouvrirSignataire(db(), e, s, contexte(req))
  const forme = versSignataire(s)
  return json({
    document: { titre: e.titre, ref: e.ref, pages: e.pages, champs: c.champs },
    signataire: { id: s.id, nom: nomDuSignataire(s), email: masquerEmail(s.email), type: forme.type, qualite: qualiteSignataire(forme) },
    autresRestants: c.autresRestants,
    message: e.message,
    statut: e.statut,
    lectureComplete: !!s.lectureCompleteLe,
    expireLe: e.expireLe.toISOString(),
  })
}
