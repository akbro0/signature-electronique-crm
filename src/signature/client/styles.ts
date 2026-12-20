/**
 * Styles de la page de signature : valeurs reprises de la charte du CRM (aperçu client, cartes, boutons),
 * aucune nouvelle charte. Classes Tailwind à valeurs exactes (couleurs à adapter : voir A-REMPLACER.md).
 */
import { focusRing } from '@/branchements/ui'

/** Carte blanche : background #fff, radius 20 px, bordure rgba(79,70,229,0.1). */
export const carte = 'rounded-[20px] border border-[rgba(79,70,229,0.1)] bg-white'
/** Carte « pointillés » (états vides / explications) : bordure 1.5 px dashed rgba(79,70,229,0.25). */
export const cartePointillee = 'rounded-[20px] border-[1.5px] border-dashed border-[rgba(79,70,229,0.25)] bg-white'
/** Bandeau sombre : #1F2937, radius 24 px. */
export const bandeau = 'rounded-[24px] bg-[#1F2937] text-white'
/** Sur-titre cyan en capitales espacées. */
export const surtitre = 'text-[10px] font-bold uppercase tracking-[0.3em] text-[#4F46E5]'
export const titre = 'font-heading text-lg font-bold leading-tight text-[#1F2937]'
export const texteDoux = 'text-[rgba(31,41,55,0.6)]'

const bouton = `inline-flex min-h-11 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap font-heading text-[13px] font-semibold transition-[filter,opacity] disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`
/** Bouton principal rouge (dégradé 135° #DC2626 → #c42a15, ombre rouge). */
export const boutonPrincipal = `${bouton} rounded-xl bg-[linear-gradient(135deg,#DC2626,#c42a15)] px-4 py-2.5 text-white shadow-[0_4px_15px_rgba(220,38,38,0.25)] hover:brightness-105 disabled:shadow-none`
/** Bouton cyan (#4F46E5 sur nuit). */
export const boutonCyan = `${bouton} rounded-xl bg-[#4F46E5] px-4 py-2.5 font-bold text-[#1F2937] hover:brightness-105`
/** Bouton contour bleu (1.5 px rgba(55,48,163,0.15), texte #3730A3, 12 px). */
export const boutonContour = `${bouton} rounded-[10px] border-[1.5px] border-[rgba(55,48,163,0.15)] bg-white px-3 py-2 text-xs text-[#3730A3] hover:bg-[rgba(79,70,229,0.06)]`
/** Bouton nuit (#1F2937). */
export const boutonNuit = `${bouton} rounded-[10px] border-[1.5px] border-[#1F2937] bg-[#1F2937] px-3 py-2 text-xs text-white`
/** Pastille (11 px, 600, 3/9 px, 999). */
export const pastille = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-[9px] py-[3px] text-[11px] font-semibold'
export const pastilleVerte = `${pastille} bg-[rgba(22,163,74,0.1)] text-[#15803D]`
export const pastilleCyan = `${pastille} bg-[rgba(79,70,229,0.1)] text-[#007A8F]`
export const pastilleRouge = `${pastille} bg-[rgba(220,38,38,0.08)] text-[#C42A15]`
/** Champ de saisie (16 px sur mobile, bordure cyan légère). */
export const champ = `block w-full min-h-11 rounded-xl border border-[rgba(79,70,229,0.25)] bg-white px-3.5 py-2.5 text-base text-[#1F2937] placeholder:text-[rgba(31,41,55,0.4)] ${focusRing}`
/** Couleurs des types de champs (mêmes couleurs que l'éditeur d'encadrés du CRM). */
export const COULEURS_CHAMPS: Record<string, string> = {
  signature: '#DC2626',
  paraphe: '#B45309',
  date: '#3730A3',
  nom: '#0E7490',
  mention: '#15803D',
  texte: '#6B7280',
  case: '#3730A3',
  qualite: '#0E7490',
}
/** Zone de dessin (pad) : fond #F3F4F6, pointillés cyan. */
export const zoneDessin = 'relative w-full overflow-hidden rounded-xl border-[1.5px] border-dashed border-[rgba(79,70,229,0.35)] bg-[#F3F4F6]'
/** Marque de l'outil (MARQUE.nomSign) : « Sign » en cyan, titre en police de titre (font-heading). */
export const marqueSign = 'font-heading font-bold tracking-tight text-[#4F46E5]'
/** Ligne de pied « Signature électronique simple · <nom de l'outil> » sur fond nuit. */
export const piedSign = 'rounded-[24px] bg-[#1F2937] text-[rgba(255,255,255,0.7)]'
