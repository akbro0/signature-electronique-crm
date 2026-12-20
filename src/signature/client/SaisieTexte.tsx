'use client'

import { LIBELLES_CHAMPS, MENTION_ATTENDUE } from '@/signature/regles/signature'
import { champ as classeChamp } from '@/signature/client/styles'

export const LONGUEURS_SAISIE: Record<string, number> = { texte: 500, qualite: 200 }

/** Consigne affichée au-dessus de la saisie, selon le type d'encadré. */
export function consigneSaisie(type: string): string | undefined {
  if (type === 'mention') return `Saisissez la mention « ${MENTION_ATTENDUE} ».`
  if (type === 'nom') return 'Votre prénom et votre nom.'
  if (type === 'qualite') return 'En quelle qualité signez-vous ce document ?'
  return undefined
}

export type SaisieTexteProps = {
  type: string
  valeur: string
  /** Erreur de la saisie : affichée DANS la fenêtre, sous le champ (au-dessus des boutons). */
  erreur: string | null
  onChange: (v: string) => void
  onValider: () => void
  autoFocus?: boolean
}

/** Saisie au clavier d'un encadré (mention, nom, qualité, texte) ; l'erreur reste dans la fenêtre de saisie. */
export function SaisieTexte({ type, valeur, erreur, onChange, onValider, autoFocus = true }: SaisieTexteProps) {
  const idErreur = `erreur-saisie-${type}`
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        onValider()
      }}
    >
      <input
        className={classeChamp}
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        maxLength={LONGUEURS_SAISIE[type] ?? 120}
        autoFocus={autoFocus}
        aria-label={(LIBELLES_CHAMPS as Record<string, string>)[type] ?? 'Valeur'}
        aria-invalid={erreur ? true : undefined}
        aria-describedby={erreur ? idErreur : undefined}
        placeholder={type === 'mention' ? MENTION_ATTENDUE : ''}
      />
      {erreur ? (
        <p id={idErreur} role="alert" data-erreur-saisie className="m-0 rounded-xl bg-[rgba(220,38,38,0.08)] px-3 py-2 text-sm font-medium text-[#C42A15]">
          {erreur}
        </p>
      ) : null}
    </form>
  )
}
