import type { ComponentPropsWithRef, ReactNode } from 'react'
import { buttonVariants, type ButtonVariant } from '@/branchements/ui/Button'
import { cx, focusRing } from '@/branchements/ui/cx'
import { Spinner } from '@/branchements/ui/Spinner'

export type IconButtonVariant = ButtonVariant | 'plain'

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-label'> {
  /** Obligatoire : décrit l'action pour les lecteurs d'écran (le bouton n'a pas de texte visible). */
  'aria-label': string
  icon: ReactNode
  variant?: IconButtonVariant
  size?: 'md' | 'lg'
  loading?: boolean
}

const tailles = {
  md: 'h-11 w-11 rounded-xl [&_svg]:h-5 [&_svg]:w-5',
  lg: 'h-12 w-12 rounded-2xl [&_svg]:h-[22px] [&_svg]:w-[22px]',
}

const variantes: Record<IconButtonVariant, string> = {
  ...buttonVariants,
  outline:
    'border border-marque-cyan/15 bg-white text-marque-night/80 shadow-marque-card hover:border-marque-cyan/40 hover:text-marque-night',
  plain: 'bg-transparent text-marque-night/70 hover:bg-marque-night/5 hover:text-marque-night',
}

/** Bouton ne contenant qu'une icône (cible tactile de 44 px minimum). */
export function IconButton({
  icon,
  variant = 'ghost',
  size = 'md',
  loading = false,
  disabled,
  type = 'button',
  className,
  title,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      title={title ?? rest['aria-label']}
      className={cx(
        'inline-flex shrink-0 items-center justify-center transition-colors duration-150',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none',
        focusRing,
        variantes[variant],
        tailles[size],
        className,
      )}
      {...rest}
    >
      <span aria-hidden="true" className="inline-flex">
        {loading ? <Spinner size="sm" label={null} /> : icon}
      </span>
    </button>
  )
}
