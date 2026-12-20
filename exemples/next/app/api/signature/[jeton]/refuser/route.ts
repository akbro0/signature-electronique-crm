import { z } from 'zod'
import { erreur, json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { COMMENTAIRE_REFUS_MAX, validerRefus } from '@/signature/regles/signature'
import { MOTIFS_REFUS } from '@/signature/contrat-complet'
import { refuserSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, lireJson } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Motif hors liste : message précis (choix de conception).
const corpsSchema = z.object({
  motif: z.enum(MOTIFS_REFUS, { error: 'Choisissez un motif dans la liste.' }),
  commentaire: z.string().trim().max(COMMENTAIRE_REFUS_MAX, `Commentaire trop long (${COMMENTAIRE_REFUS_MAX} caractères au maximum).`).default(''),
})

/**
 * POST /api/signature/[jeton]/refuser { motif, commentaire? } — refus motivé du signataire : enveloppe « refusee »
 * (liens de TOUS les signataires désactivés), journal « refus », document du CRM marqué « refusé », activité, e-mail
 * d'information à l'entreprise. Le lien devient inactif.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const corps = await lireJson(req, corpsSchema)
  if (!corps.ok) return corps.reponse
  const controle = validerRefus(corps.data)
  if (!controle.ok) return erreur(400, 'entree_invalide', controle.message)
  const ok = await refuserSignataire(db(), c.e, c.s, contexte(req), { motif: controle.motif, commentaire: controle.commentaire })
  if (!ok) return erreur(409, 'refus_impossible', 'Ce document ne peut plus être refusé.')
  return json({ ok: true })
}
