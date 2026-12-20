/**
 * Outils communs aux gabarits d'e-mails de signature (gabarits-signature.ts).
 * 🔌 L'ENVOI des e-mails n'est pas ici : le module les met en file (src/branchements/documents-crm.ts,
 * `mettreEnFileEmail`) et votre CRM les envoie avec son propre service d'e-mail, en appelant
 * `rendreGabaritSignature` pour obtenir le HTML et le texte (voir BRANCHEMENTS.md).
 */
import { MARQUE } from '@/marque'

/** Coordonnées de l'organisation qui envoie (réglages de votre CRM, section « entreprise »). */
export type Entreprise = { nom?: unknown; raison?: unknown; adresse?: unknown; tel?: unknown; email?: unknown; site?: unknown; siret?: unknown }

/** Identifiant du logo joint à l'e-mail en pièce « inline » (cid:…). 🔌 Joignez votre logo PNG sous ce Content-ID. */
export const CID_LOGO = `logo@${MARQUE.domaine}`

const txt = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function echapper(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Lignes de coordonnées du pied d'e-mail (texte), d'après les réglages « entreprise ». */
export function coordonnees(e: Entreprise): string[] {
  const lignes = [txt(e.raison) || txt(e.nom), txt(e.adresse).replace(/\s*\n\s*/g, ', '), [txt(e.tel), txt(e.email), txt(e.site)].filter(Boolean).join(' · ')]
  if (txt(e.siret)) lignes.push(`SIRET ${txt(e.siret)}`)
  return lignes.filter(Boolean)
}
