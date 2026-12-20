/** Assemble des classes CSS en ignorant les valeurs vides. */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}

/** Anneau de focus clavier commun à tous les éléments interactifs du kit. */
export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marque-cyan focus-visible:ring-offset-2 focus-visible:ring-offset-white'
