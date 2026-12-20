/**
 * Petit kit d'interface (React + Tailwind CSS) utilisé par les écrans du signataire.
 * 🔌 Remplaçable par les composants de votre CRM (mêmes noms et propriétés : Modal, Spinner, focusRing).
 * Couleurs de la marque : classes `marque-*` (voir tailwind.marque.ts).
 */
export { cx, focusRing } from './cx'
export { Button, buttonSizes, buttonVariants, type ButtonProps, type ButtonSize, type ButtonVariant } from './Button'
export { IconButton, type IconButtonProps, type IconButtonVariant } from './IconButton'
export { Spinner, type SpinnerProps, type SpinnerSize } from './Spinner'
export { Modal, type ModalProps, type ModalSize } from './Modal'
