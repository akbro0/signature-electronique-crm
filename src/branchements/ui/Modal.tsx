'use client'

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cx } from '@/branchements/ui/cx'
import { IconButton } from '@/branchements/ui/IconButton'

export type ModalSize = 'sm' | 'md' | 'lg'

export interface ModalProps {
  open: boolean
  /** Appelé par Échap, le bouton « Fermer » ou un clic sur le fond. */
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  /** Boutons du bas (empilés sur mobile, alignés à droite sur ordinateur). */
  footer?: ReactNode
  /** Largeur sur ordinateur (≥ 768 px). */
  size?: ModalSize
  /**
   * Présentation sur mobile (< 768 px) :
   * - « fullscreen » : feuille plein écran qui monte du bas (formulaires, fiches) ;
   * - « sheet » : feuille à hauteur du contenu (confirmations, choix courts).
   */
  mobile?: 'fullscreen' | 'sheet'
  /** Élément qui reçoit le focus à l'ouverture (sinon la fenêtre elle-même). */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Ferme la fenêtre au clic sur le fond (vrai par défaut). */
  closeOnBackdrop?: boolean
  /**
   * Fenêtre fermable (vrai par défaut). Faux : ni bouton « Fermer », ni Échap, ni clic sur le fond (ex. espace client
   * désactivé : la fenêtre reste tant que l'accès est fermé ; ses propres boutons sont les seules sorties).
   */
  dismissible?: boolean
  className?: string
}

const DUREE_ANIMATION = 200

const SELECTEUR_FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',')

/** Pile des fenêtres ouvertes : seule la dernière réagit à Échap et Tab. */
const pile: string[] = []
let verrousDefilement = 0
let overflowInitial = ''

const largeurs: Record<ModalSize, string> = { sm: 'md:max-w-md', md: 'md:max-w-lg', lg: 'md:max-w-2xl' }

function elementsFocusables(racine: HTMLElement): HTMLElement[] {
  return Array.from(racine.querySelectorAll<HTMLElement>(SELECTEUR_FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]'),
  )
}

/**
 * Fenêtre modale : centrée sur ordinateur, feuille depuis le bas sur mobile.
 * Piège le focus, se ferme avec Échap et rend le focus à l'élément d'origine.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  mobile = 'fullscreen',
  initialFocusRef,
  closeOnBackdrop = true,
  dismissible = true,
  className,
}: ModalProps) {
  const uid = useId()
  const titreId = `${uid}-titre`
  const descId = `${uid}-desc`
  const panneau = useRef<HTMLDivElement>(null)
  const [monte, setMonte] = useState(false)
  const [visible, setVisible] = useState(false)

  // Montage / démontage avec animation.
  useEffect(() => {
    if (open) {
      setMonte(true)
      let r2 = 0
      const r1 = requestAnimationFrame(() => {
        r2 = requestAnimationFrame(() => setVisible(true))
      })
      return () => {
        cancelAnimationFrame(r1)
        cancelAnimationFrame(r2)
      }
    }
    setVisible(false)
    const t = window.setTimeout(() => setMonte(false), DUREE_ANIMATION)
    return () => window.clearTimeout(t)
  }, [open])

  // Focus initial, verrou du défilement, retour du focus à la fermeture.
  useEffect(() => {
    if (!open || !monte) return
    const precedent = document.activeElement instanceof HTMLElement ? document.activeElement : null
    pile.push(uid)
    if (verrousDefilement === 0) {
      overflowInitial = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    verrousDefilement += 1
    const cible = initialFocusRef?.current ?? panneau.current
    cible?.focus({ preventScroll: true })
    return () => {
      const i = pile.lastIndexOf(uid)
      if (i >= 0) pile.splice(i, 1)
      verrousDefilement -= 1
      if (verrousDefilement === 0) document.body.style.overflow = overflowInitial
      if (precedent && document.contains(precedent)) precedent.focus({ preventScroll: true })
    }
  }, [open, monte, uid, initialFocusRef])

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (pile[pile.length - 1] !== uid) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        if (dismissible) onClose()
        return
      }
      if (e.key !== 'Tab' || !panneau.current) return
      const focusables = elementsFocusables(panneau.current)
      const premier = focusables[0]
      const dernier = focusables[focusables.length - 1]
      if (!premier || !dernier) {
        e.preventDefault()
        panneau.current.focus()
        return
      }
      const actif = document.activeElement
      if (e.shiftKey && (actif === premier || actif === panneau.current)) {
        e.preventDefault()
        dernier.focus()
      } else if (!e.shiftKey && actif === dernier) {
        e.preventDefault()
        premier.focus()
      }
    },
    [onClose, uid, dismissible],
  )

  if (!monte) return null

  const pleinEcran = mobile === 'fullscreen'
  const aUnCorps = children !== undefined && children !== null && children !== false

  return createPortal(
    <div
      // marque-tw : préflight Tailwind limité, pour une page hôte sans préflight global (classe à définir dans la feuille de style de votre CRM).
      className="marque-tw fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
      onKeyDown={onKeyDown}
    >
      <div
        aria-hidden="true"
        onClick={closeOnBackdrop && dismissible ? onClose : undefined}
        className={cx(
          'absolute inset-0 bg-marque-night/40 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none',
          visible ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div
        ref={panneau}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titreId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cx(
          'relative flex w-full flex-col overflow-hidden bg-white shadow-marque-pop outline-none',
          'transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none',
          pleinEcran ? 'h-dvh' : 'max-h-[92dvh] rounded-t-3xl',
          'md:h-auto md:max-h-[85dvh] md:rounded-3xl',
          largeurs[size],
          visible
            ? 'translate-y-0 opacity-100 md:scale-100'
            : 'translate-y-full opacity-100 md:translate-y-2 md:scale-[0.98] md:opacity-0',
          className,
        )}
      >
        {!pleinEcran && dismissible ? (
          <span aria-hidden="true" className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-marque-night/15 md:hidden" />
        ) : null}
        <div
          className={cx(
            'flex shrink-0 items-start gap-3 pb-3 pl-5 pr-3 md:pl-6 md:pt-4',
            aUnCorps && 'border-b border-marque-cyan/10',
            pleinEcran ? 'pt-[calc(0.75rem+env(safe-area-inset-top))]' : 'pt-2',
          )}
        >
          <div className="min-w-0 flex-1 pt-2">
            <h2 id={titreId} className="font-heading text-lg font-semibold leading-tight text-marque-night md:text-xl">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="mt-1 text-[15px] leading-relaxed text-marque-night/70">
                {description}
              </p>
            ) : null}
          </div>
          {dismissible ? <IconButton aria-label="Fermer" icon={<X />} variant="plain" onClick={onClose} /> : null}
        </div>
        {aUnCorps ? (
          <div
            className={cx(
              'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 md:px-6',
              !footer && 'pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-6',
            )}
          >
            {children}
          </div>
        ) : (
          <div className="flex-1" />
        )}
        {footer ? (
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-marque-cyan/10 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:flex-row sm:justify-end md:px-6 md:pb-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
