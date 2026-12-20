import { erreur, json, reponseTropDEssais } from '@/branchements/http'
import { db } from '@/branchements/base'
import { masquerEmail } from '@/signature/regles/signature'
import { verifierLimite } from '@/branchements/limite-debit'
import { CODE_VALIDITE_MIN } from '@/signature/contrat'
import { creerCodeSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, envoyerCodeParEmail, LIMITE_CODE } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * POST /api/signature/[jeton]/code — envoie un code à 6 chiffres par e-mail au signataire du lien (5 envois / h par signataire).
 * Exige que sa lecture complète ait été enregistrée. Le moteur journalise « code_envoye » (sans le code) ;
 * le code n'apparaît jamais dans la réponse.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  if (!s.lectureCompleteLe) return erreur(409, 'lecture_incomplete', "Lisez d'abord le document jusqu'à la dernière page.")
  const d = await verifierLimite(`signature-envoi-code:${e.id}${s.id ? `:${s.id}` : ''}`, LIMITE_CODE)
  if (!d.autorise) return reponseTropDEssais(d.reessayerDansSec)
  const { code } = await creerCodeSignataire(db(), e, s, contexte(req))
  await envoyerCodeParEmail(e, s.email, code)
  return json({ ok: true, destinataire: masquerEmail(s.email), validiteMin: CODE_VALIDITE_MIN })
}
