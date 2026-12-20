import { erreur, gardeCrm, json } from '@/branchements/http'
import { exigerSessionAdmin } from '@/branchements/acces'
import { db } from '@/branchements/base'
import { TAILLE_MAX_FICHIER } from '@/branchements/divers'
import { hostKind } from '@/branchements/http'
import { lireOctets } from '@/branchements/http'
import { verifierPdf } from '@/signature/serveur'
import { autoritesConnues } from '@/signature/serveur/integrite'
import { gardeEspace, limiterIp, LIMITE_VERIFIER_PDF } from '@/signature/serveur/http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * POST /api/signature/verifier-pdf (corps : le PDF, ≤ 50 Mo) → résultat de verifierPdf : signé par la clé de l'outil (booléen),
 * integre, keyId?, preuveId?, signeLe?, details[].
 * Public sur l'hôte espace (limite par IP) ; sur l'hôte crm, réservé à la session de l'administrateur
 * (bouton « Vérifier l'intégrité » du dossier de preuve). Vérification cryptographique réelle (signature PAdES,
 * clé de l'outil connue) : jamais « intègre » sans contrôle.
 */
export async function POST(req: Request) {
  if (hostKind(req.headers.get('host')) === 'crm') {
    const garde = gardeCrm(req)
    if (garde) return garde
    const s = await exigerSessionAdmin()
    if (!s.ok) return s.reponse
  } else {
    const garde = gardeEspace(req)
    if (garde) return garde
    const limite = await limiterIp(req, 'signature-verifier-pdf', LIMITE_VERIFIER_PDF)
    if (limite) return limite
  }
  const octets = await lireOctets(req, TAILLE_MAX_FICHIER)
  if (!octets.ok) return octets.reponse
  const debut = new TextDecoder('latin1').decode(octets.octets.subarray(0, 8))
  if (!debut.startsWith('%PDF-')) return erreur(400, 'pas_un_pdf', 'Le fichier déposé n’est pas un PDF.')
  return json(await verifierPdf(octets.octets, { base: db(), autoritesPem: await autoritesConnues() }))
}
