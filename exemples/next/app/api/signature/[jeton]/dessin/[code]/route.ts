import { z } from 'zod'
import { erreur, json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { estDessine } from '@/signature/regles/champs-signature'
import { dessinValide, LIBELLES_CHAMPS, valeurValide } from '@/signature/regles/signature'
import { env } from '@/branchements/env'
import { dossierStockage } from '@/branchements/stockage'
import { chargerEnveloppe, contexte, lireJson } from '@/signature/serveur/http'
import { deposerDessin, deposerSaisie, enTeteCookieTelephone, etatSessionTelephone, idDessin, lireCookieTelephone, messageJetonDessin, ouvrirSessionTelephone } from '@/signature/serveur/qr'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Dessin PNG (data URL, 200 Ko) ou saisie (500 caractères) : 400 Ko de JSON au plus. */
const CORPS_MAX = 400_000
const corpsSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ouvrir') }),
  z.object({ action: z.literal('deposer'), champ: z.string().min(1).max(60), valeur: z.string().max(250_000) }),
])
const LONGUEUR_MAX: Record<string, number> = { texte: 500, qualite: 200 }

/**
 * POST /api/signature/[jeton]/dessin/[code] — TÉLÉPHONE ouvert par le QR code unique (le code court est la clé).
 * - { action: 'ouvrir' } : ouvre la session téléphone (usage unique : le premier appareil la garde ; cookie HttpOnly
 *   dont seule l'empreinte est journalisée dans « qr_utilise », origine téléphone). Rouvrir depuis le même téléphone : ok.
 * - { action: 'deposer', champ, valeur } : dépôt d'un encadré du signataire pendant les 10 min du code (plusieurs dépôts
 *   permis) ; un dessin (signature ou initiales) remplit TOUS les champs de ce type du signataire : un « dessin_valide »
 *   par champ (origine téléphone) ; une saisie au clavier : « champs_remplis » (origine téléphone). L'ordinateur suit
 *   les dépôts en direct par GET …/dessin.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string; code: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  const { code } = await ctx.params
  const lien = { enveloppeId: e.id, signataireId: idDessin(s) }
  const cookie = lireCookieTelephone(req.headers.get('cookie'), true)
  const etat = await etatSessionTelephone(db(), code, lien, cookie)
  if (!etat.ok) return erreur(etat.raison === 'utilise' || etat.raison === 'expire' ? 410 : 404, `code_${etat.raison}`, messageJetonDessin(etat.raison))
  const corps = await lireJson(req, corpsSchema, CORPS_MAX)
  if (!corps.ok) return corps.reponse
  const ctxTel = contexte(req)
  const data = corps.data

  if (data.action === 'ouvrir') {
    if (etat.ouverte) return json({ ok: true, expireLe: etat.jeton.expireLe.toISOString() })
    const session = await ouvrirSessionTelephone(db(), etat.jeton, ctxTel)
    if (!session) return erreur(410, 'code_utilise', messageJetonDessin('utilise'))
    const reponse = json({ ok: true, expireLe: etat.jeton.expireLe.toISOString() })
    reponse.headers.append('Set-Cookie', enTeteCookieTelephone(etat.jeton.id, session.secret, etat.jeton.expireLe, env().ESPACE_URL.startsWith('https://')))
    return reponse
  }

  if (!etat.ouverte) return erreur(409, 'session_telephone', 'Rouvrez la page en scannant le QR code affiché sur votre ordinateur.')
  const champ = c.champs.find((ch) => ch.id === data.champ)
  if (!champ || champ.type === 'date') return erreur(400, 'entree_invalide', 'Ce champ ne vous est pas attribué.')
  const valeur = data.valeur.trim()

  if (estDessine(champ.type)) {
    if (!dessinValide(valeur)) return erreur(400, 'entree_invalide', 'Dessinez avant de valider.')
    const champs = c.champs.filter((ch) => ch.type === champ.type).map((ch) => ch.id)
    const { sha } = await deposerDessin(db(), dossierStockage(env().STORAGE_DIR), {
      ...lien,
      image: valeur,
      type: champ.type === 'paraphe' ? 'paraphe' : 'signature',
      origine: 'telephone',
      contexte: ctxTel,
      jetonDessinId: etat.jeton.id,
      champs,
    })
    return json({ ok: true, sha, champs })
  }

  const accepte = champ.type === 'case' ? valeur === '' || valeur === 'oui' : valeurValide(champ.type, valeur) && valeur.length <= (LONGUEUR_MAX[champ.type] ?? 120)
  if (!accepte) return erreur(400, 'entree_invalide', champ.type === 'mention' ? 'La mention saisie est incorrecte.' : 'Complétez ce champ.')
  await deposerSaisie(db(), { ...lien, champ: champ.id, type: champ.type, libelle: LIBELLES_CHAMPS[champ.type], valeur, contexte: ctxTel, jetonDessinId: etat.jeton.id })
  return json({ ok: true, champs: [champ.id] })
}
