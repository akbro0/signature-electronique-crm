'use client'

import type { ReactNode } from 'react'
import { BadgeCheck } from 'lucide-react'
import type { CompteurType } from '@/signature/client/remplissage'
import { pastilleVerte } from '@/signature/client/styles'

/**
 * EN-TÊTE ANCRÉ (collé en haut pendant le défilement) : ce qui RESTE à signer, parapher ou remplir, par type, en temps
 * réel. Toucher un type fait défiler jusqu'à son premier encadré manquant et le met en évidence (il ne le remplit pas).
 * Téléphone : une seule ligne de 40 px ; ordinateur (≥ 768 px) : 56 px.
 */
export function EnteteRestants({ compteurs, couleur, onAller }: { compteurs: CompteurType[]; couleur: string; onAller: (c: CompteurType) => void }) {
  return (
    <div data-entete-ancre className="sticky top-0 z-30 -mx-4 border-b border-[rgba(79,70,229,0.12)] bg-white/95 backdrop-blur-xl md:mx-0 md:rounded-b-2xl md:border-x" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="flex h-10 items-center gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:h-14 md:gap-2">
        {compteurs.length ? (
          <>
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-[rgba(31,41,55,0.7)] md:text-[11px]">Reste</span>
            <ul className="m-0 flex list-none items-center gap-1.5 p-0 md:gap-2" aria-label="Reste à faire">
              {compteurs.map((c) => (
                <li key={c.type} className="shrink-0">
                  <button
                    type="button"
                    data-manquant={c.type}
                    onClick={() => onAller(c)}
                    className="relative inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] bg-white px-2.5 text-[11px] font-semibold text-[#1F2937] after:absolute after:-inset-y-2 after:inset-x-0 after:content-[''] md:h-9 md:px-3 md:text-xs"
                    style={{ borderColor: couleur }}
                    aria-label={`${c.libelle} : ${c.nombre} à faire. Afficher le premier sur le document`}
                  >
                    <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: couleur }} />
                    {c.libelle}
                    <span className="rounded-full bg-[rgba(31,41,55,0.08)] px-1.5 text-[10px] md:text-[11px]">{c.nombre}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <span className={`${pastilleVerte} shrink-0`}>
            <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" /> Tous les encadrés sont remplis
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * PIED DE PAGE FIXE (bas de l'écran) : progression et bouton « Continuer ». Téléphone : 56 px au plus ; ordinateur : plus aéré.
 */
export function PiedFixe({ children }: { children: ReactNode }) {
  return (
    <div
      data-pied-ancre
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[rgba(79,70,229,0.12)] bg-white/95 px-4 pt-[5px] backdrop-blur-xl md:pt-3"
      style={{ paddingBottom: 'max(5px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 md:pb-[7px]">{children}</div>
    </div>
  )
}

/** Réserve en bas de page : le dernier contenu n'est jamais caché par le pied fixe. */
export const ReservePied = () => <div aria-hidden="true" className="h-16 shrink-0 md:h-20" />

