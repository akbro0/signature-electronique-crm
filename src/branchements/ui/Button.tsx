import type { ComponentPropsWithRef, ReactNode } from 'react'
import { cx, focusRing } from '@/branchements/ui/cx'
import { Spinner } from '@/branchements/ui/Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  /** primary = action principale (rouge), secondary = bleu nuit, outline, ghost, danger (suppression). */
  variant?: ButtonVariant
  size?: ButtonSize
  /** Affiche un indicateur et désactive le bouton. */
  loading?: boolean
  /** Icône (élément, ex. `<Plus />`), placée avant le texte par défaut. */
  icon?: ReactNode
  iconPosition?: 'start' | 'end'
  fullWidth?: boolean
}

export const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-b from-marque-red to-marque-red-dark text-white shadow-[0_6px_20px_rgba(220,38,38,0.28)] hover:brightness-105 active:brightness-95',
  secondary: 'bg-marque-night text-white shadow-marque-card hover:bg-marque-blue',
  outline: 'border border-marque-blue/20 bg-white text-marque-blue hover:border-marque-blue/40 hover:bg-marque-glacier',
  ghost: 'bg-transparent text-marque-night/80 hover:bg-marque-cyan/10 hover:text-marque-night',
  danger:
    'border border-marque-red-dark/30 bg-white text-marque-red-dark hover:border-marque-red-dark hover:bg-marque-red-dark hover:text-white',
}

export const buttonSizes: Record<ButtonSize, string> = {
  sm: 'min-h-10 gap-1.5 rounded-xl px-3.5 text-sm [@media(pointer:coarse)]:min-h-11',
  md: 'min-h-11 gap-2 rounded-xl px-5 text-[15px]',
  lg: 'min-h-[52px] gap-2.5 rounded-2xl px-6 text-base',
}

/** Bouton du kit d'interface. Toujours un vrai `<button>` (type="button" par défaut). */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  iconPosition = 'start',
  fullWidth = false,
  disabled,
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  const visuel = loading ? <Spinner size="sm" label={null} /> : icon
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-semibold transition-[background-color,color,border-color,filter] duration-150',
        '[&_svg]:h-[1.15em] [&_svg]:w-[1.15em] [&_svg]:shrink-0',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:hover:brightness-100',
        focusRing,
        buttonVariants[variant],
        buttonSizes[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {iconPosition === 'start' && visuel ? (
        <span aria-hidden="true" className="inline-flex">
          {visuel}
        </span>
      ) : null}
      {children}
      {iconPosition === 'end' && visuel ? (
        <span aria-hidden="true" className="inline-flex">
          {visuel}
        </span>
      ) : null}
    </button>
  )
}
