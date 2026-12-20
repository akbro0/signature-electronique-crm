import { LoaderCircle } from 'lucide-react'
import { cx } from '@/branchements/ui/cx'

export type SpinnerSize = 'sm' | 'md' | 'lg'

export interface SpinnerProps {
  size?: SpinnerSize
  /** Texte lu par les lecteurs d'écran. Passer `null` si le contexte l'annonce déjà (bouton occupé). */
  label?: string | null
  className?: string
}

const tailles: Record<SpinnerSize, string> = { sm: 'h-4 w-4', md: 'h-5 w-5', lg: 'h-8 w-8' }

/** Indicateur de chargement circulaire. */
export function Spinner({ size = 'md', label = 'Chargement…', className }: SpinnerProps) {
  const icone = (
    <LoaderCircle
      aria-hidden="true"
      className={cx('shrink-0 animate-spin motion-reduce:animate-none', tailles[size], className)}
    />
  )
  if (label === null) return icone
  return (
    <span role="status" className="inline-flex items-center">
      {icone}
      <span className="sr-only">{label}</span>
    </span>
  )
}
