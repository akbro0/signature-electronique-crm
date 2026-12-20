'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser, RotateCcw, Check } from 'lucide-react'
import { Spinner } from '@/branchements/ui'
import { boutonContour, boutonPrincipal, texteDoux, zoneDessin } from '@/signature/client/styles'

/** Taille de l'image produite (PNG transparent) : proportions d'un champ signature par défaut (30 % × 8 % d'une page A4 ≈ 2,65:1). */
export const DIMENSIONS = {
  signature: { largeur: 600, hauteur: 226, trait: 3.5 },
  paraphe: { largeur: 240, hauteur: 140, trait: 3 },
} as const

type Point = { x: number; y: number }

export type PadDessinProps = {
  type: 'signature' | 'paraphe'
  /** Dessin validé : PNG (data URL, fond transparent). */
  onValider: (png: string) => void
  occupe?: boolean
  libelleValider?: string
  /** Changer cette valeur remet le pad à zéro. */
  cle?: string | number
}

/** L'appareil est tactile (téléphone, tablette) : tracé manuscrit plutôt que souris. */
export function appareilTactile(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
}

/**
 * Pad de dessin OBLIGATOIRE : signature ou paraphe tracé de manière manuscrite sur écran tactile, à la souris ou au pavé tactile (canvas), avec
 * Effacer (dernier trait), Recommencer (tout) et Valider (actif seulement après un tracé). Aucune saisie au clavier.
 */
export function PadDessin({ type, onValider, occupe = false, libelleValider, cle }: PadDessinProps) {
  const { largeur, hauteur, trait } = DIMENSIONS[type]
  const canvas = useRef<HTMLCanvasElement>(null)
  const traits = useRef<Point[][]>([])
  const enCours = useRef<Point[] | null>(null)
  const [nbTraits, setNbTraits] = useState(0)

  const redessiner = useCallback(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = trait
    ctx.strokeStyle = '#1F2937'
    for (const t of traits.current) {
      if (!t.length) continue
      ctx.beginPath()
      ctx.moveTo(t[0]!.x, t[0]!.y)
      if (t.length === 1) ctx.lineTo(t[0]!.x + 0.1, t[0]!.y + 0.1)
      for (let i = 1; i < t.length; i++) ctx.lineTo(t[i]!.x, t[i]!.y)
      ctx.stroke()
    }
  }, [trait])

  const recommencer = useCallback(() => {
    traits.current = []
    enCours.current = null
    setNbTraits(0)
    redessiner()
  }, [redessiner])

  useEffect(() => {
    recommencer()
  }, [cle, type, recommencer])

  const effacer = () => {
    traits.current = traits.current.slice(0, -1)
    setNbTraits(traits.current.length)
    redessiner()
  }

  const position = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * largeur, y: ((e.clientY - r.top) / r.height) * hauteur }
  }
  const debut = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (occupe) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = position(e)
    enCours.current = [p]
    traits.current = [...traits.current, enCours.current]
    setNbTraits(traits.current.length)
    redessiner()
  }
  const mouvement = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = enCours.current
    if (!t) return
    e.preventDefault()
    const p = position(e)
    const ctx = e.currentTarget.getContext('2d')
    const d = t[t.length - 1]!
    if (ctx) {
      ctx.beginPath()
      ctx.moveTo(d.x, d.y)
      ctx.lineTo(p.x, p.y)
      ctx.stroke()
    }
    t.push(p)
  }
  const fin = () => {
    enCours.current = null
  }

  const valider = () => {
    if (!nbTraits || !canvas.current || occupe) return
    onValider(canvas.current.toDataURL('image/png'))
  }

  const libelle = type === 'paraphe' ? 'votre paraphe' : 'votre signature'
  return (
    <div className="flex flex-col gap-3" data-pad={type}>
      <div className={zoneDessin} style={{ aspectRatio: `${largeur} / ${hauteur}` }}>
        <canvas
          ref={canvas}
          width={largeur}
          height={hauteur}
          className="absolute inset-0 h-full w-full touch-none"
          aria-label={`Zone de dessin : ${libelle}`}
          data-traits={nbTraits}
          onPointerDown={debut}
          onPointerMove={mouvement}
          onPointerUp={fin}
          onPointerCancel={fin}
          onPointerLeave={fin}
        />
        {!nbTraits ? <span className={`pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs ${texteDoux}`}>Dessinez {libelle} ici</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={boutonContour} onClick={effacer} disabled={!nbTraits || occupe}>
          <Eraser aria-hidden="true" className="h-3.5 w-3.5" /> Effacer
        </button>
        <button type="button" className={boutonContour} onClick={recommencer} disabled={!nbTraits || occupe}>
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" /> Recommencer
        </button>
        <button type="button" className={`${boutonPrincipal} ml-auto`} onClick={valider} disabled={!nbTraits || occupe}>
          {occupe ? <Spinner size="sm" label={null} /> : <Check aria-hidden="true" className="h-4 w-4" />} {libelleValider ?? 'Valider'}
        </button>
      </div>
    </div>
  )
}
