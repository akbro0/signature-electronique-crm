'use client'

import type { CSSProperties } from 'react'
import { Check } from 'lucide-react'
import { estDessine } from '@/signature/regles/champs-signature'
import { dateSignature } from '@/signature/regles/signature'
import { libelleEncadre, libelleType } from '@/signature/client/remplissage'

/** Pulsation de mise en évidence (2 s, couleur du signataire via --marque-couleur) : clic sur un élément manquant de l'en-tête. */
export const STYLE_ENCADRES = `
@keyframes marque-pulsation { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--marque-couleur) 55%, transparent); } 50% { box-shadow: 0 0 0 8px color-mix(in srgb, var(--marque-couleur) 0%, transparent); } }
.marque-pulsation { animation: marque-pulsation 0.66s ease-in-out 3; outline: 3px solid var(--marque-couleur); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .marque-pulsation { animation: none; } }
`

export function StylesEncadres() {
  return <style>{STYLE_ENCADRES}</style>
}

export type EncadreProps = {
  champ: { id: string; type: string }
  valeur: string
  rempli: boolean
  /** Couleur du signataire (couleurSignataire) : contour de l'encadré. */
  couleur: string
  surbrillance?: boolean
  onClick?: () => void
  /** Encadré non cliquable (lecture, relecture). */
  inactif?: boolean
  className?: string
  style?: CSSProperties
}

/**
 * Encadré à remplir (document à l'ordinateur, liste du téléphone) : vide, il affiche en grosses capitales grises son
 * libellé (SIGNATURE, INITIALES…) dans le contour pointillé de la couleur du signataire ; rempli, le dessin ou la valeur.
 * Le texte s'adapte à la taille de l'encadré (unités de conteneur) : la taille des champs venus du serveur est conservée.
 */
export function Encadre({ champ, valeur, rempli, couleur, surbrillance = false, onClick, inactif = false, className = '', style }: EncadreProps) {
  const libelle = libelleEncadre(champ.type)
  const image = estDessine(champ.type) && rempli
  const texte = champ.type === 'date' ? valeur || dateSignature() : valeur
  return (
    <button
      type="button"
      data-champ={champ.id}
      data-type={champ.type}
      data-rempli={rempli ? '1' : '0'}
      data-surbrillance={surbrillance ? '1' : undefined}
      aria-label={`${libelleType(champ.type)}${rempli ? ' (rempli)' : ' (à compléter)'}`}
      onClick={inactif ? undefined : onClick}
      aria-disabled={inactif || undefined}
      tabIndex={inactif ? -1 : undefined}
      className={`box-border flex items-center justify-center overflow-hidden rounded-md border-2 leading-none ${inactif ? 'cursor-default' : 'cursor-pointer'} ${surbrillance ? 'marque-pulsation' : ''} ${className}`}
      style={{
        containerType: 'size',
        borderColor: couleur,
        borderStyle: rempli ? 'solid' : 'dashed',
        background: rempli ? '#ffffffcc' : `${couleur}12`,
        ['--marque-couleur' as string]: couleur,
        ...style,
      }}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={valeur} alt="" className="h-full w-full object-contain" />
      ) : champ.type === 'case' ? (
        rempli ? <Check aria-hidden="true" className="h-[80%] w-[80%]" style={{ color: couleur }} /> : null
      ) : rempli ? (
        <span className="truncate px-[4%] font-medium text-[#1F2937]" style={{ fontSize: 'clamp(7px, min(55cqh, 9cqw), 15px)' }}>
          {texte}
        </span>
      ) : (
        <span
          data-libelle-encadre
          className="overflow-hidden whitespace-nowrap px-[3%] font-heading font-bold uppercase tracking-[0.06em] text-[rgba(31,41,55,0.45)]"
          style={{ fontSize: `clamp(4.5px, min(48cqh, ${Math.max(4, Math.floor(125 / Math.max(libelle.length, 4)))}cqw), 22px)` }}
        >
          {libelle}
        </span>
      )}
    </button>
  )
}
