import { createHash } from 'node:crypto'
import { z } from 'zod'
import { MARQUE } from '@/marque'
import { erreur, json } from '@/branchements/http'
import { db } from '@/branchements/base'
import { controlerChamps } from '@/signature/regles/signature'
import { env } from '@/branchements/env'
import { dossierStockage } from '@/branchements/stockage'
import { NavigateurAbsent } from '@/branchements/impression'
import { analyserUserAgent, CertificatSignataireInutilisable, ClesAbsentes, FichierAbsent, signerSignataire } from '@/signature/serveur'
import { chargerEnveloppe, contexte, lireCookieSession, lireJson } from '@/signature/serveur/http'
import { decoderDessin, idDessin, origineDessin } from '@/signature/serveur/qr'

/** Signatures et paraphes tracés (images PNG) : jusqu'à 2 Mo de JSON. */
const CORPS_MAX = 2_000_000

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Consentement absent ou faux : message précis (choix de conception).
const corpsSchema = z.object({
  champs: z.array(z.object({ id: z.string().min(1).max(60), valeur: z.string().max(250_000).optional() })).max(200),
  consentement: z.literal(true, { error: 'Le consentement est obligatoire pour signer.' }),
})

/**
 * POST /api/signature/[jeton]/signer { champs, consentement: true } — session de signature de CE signataire (code vérifié),
 * SES champs obligatoires remplis (dessin de signature requis), puis signature réelle par le moteur : certificat personnel
 * et PDF du signataire, et, quand tous les signataires obligatoires ont signé, sceau de l'outil (MARQUE.nomSign), dossier de preuve
 * complet, document du CRM « signé », e-mails « Votre document signé ». Jamais « ok » sans signature réelle.
 */
export async function POST(req: Request, ctx: { params: Promise<{ jeton: string }> }) {
  const c = await chargerEnveloppe(req, ctx.params)
  if (!c.ok) return c.reponse
  const { e, s } = c
  const sessionJeton = lireCookieSession(req)
  if (!sessionJeton) return erreur(401, 'session_absente', 'Vérifiez votre code avant de signer.')
  const corps = await lireJson(req, corpsSchema, CORPS_MAX)
  if (!corps.ok) return corps.reponse
  const controle = controlerChamps(c.champs, corps.data.champs)
  if (!controle.ok) return erreur(400, 'champs_incomplets', controle.message, { manquants: controle.manquants })
  // Appareil qui a dessiné la signature : celui du dépôt du dessin (QR → téléphone), sinon celui de cette requête.
  const dessin = controle.champs.find((ch) => ch.type === 'signature')?.valeur
  const octets = dessin ? decoderDessin(dessin) : null
  const ctxReq = contexte(req)
  const origine = (octets && (await origineDessin(db(), e.id, createHash('sha256').update(octets).digest('hex'), idDessin(s)))) ?? (analyserUserAgent(ctxReq.userAgent ?? '').appareil === 'Ordinateur' ? 'ordinateur' : 'telephone')
  let r
  try {
    r = await signerSignataire(
      db(),
      dossierStockage(env().STORAGE_DIR),
      { enveloppeId: e.id, signataireId: s.id, champs: controle.champs.map(({ id, valeur }) => ({ id, valeur })), consentement: true, sessionJeton, contexte: ctxReq, origine },
      { espaceUrl: env().ESPACE_URL },
    )
  } catch (err) {
    if (err instanceof ClesAbsentes || err instanceof NavigateurAbsent || err instanceof FichierAbsent || err instanceof CertificatSignataireInutilisable) {
      console.error(`[signature] signature impossible (${e.id}) : ${err.message}`)
      // ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple
      return erreur(503, 'signature_indisponible', `La signature est momentanément indisponible. Réessayez dans quelques minutes ou contactez votre interlocuteur ${MARQUE.nom}.`)
    }
    throw err
  }
  if (!r.ok) {
    if (r.raison === 'session') return erreur(401, 'session_absente', r.message)
    if (r.raison === 'consentement' || r.raison === 'champs') return erreur(400, 'champs_incomplets', r.message, { manquants: r.manquants ?? [] })
    return erreur(409, 'signature_impossible', r.message)
  }
  if (!r.finalise) {
    const restants = c.signataires.filter((x) => x.id !== s.id && x.obligatoire && x.statut !== 'signe' && x.statut !== 'refuse').length
    return json({ ok: true, finalise: false, restants })
  }
  return json({ ok: true, finalise: true, restants: 0, telecharger: `/api/signature/${c.jeton}/signe`, preuveId: r.preuve.id })
}
