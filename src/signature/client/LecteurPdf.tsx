'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Spinner } from '@/branchements/ui'
import { carte, texteDoux } from '@/signature/client/styles'

type DocumentPdf = { numPages: number; getPage(n: number): Promise<PagePdf> }
type TacheRendu = { promise: Promise<void>; cancel(): void }
type PagePdf = { getViewport(o: { scale: number }): { width: number; height: number }; render(o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): TacheRendu }

/** Chargement de pdf.js (module ES) et de son worker, côté navigateur uniquement. */
async function chargerPdfJs() {
  const pdfjs = await import('pdfjs-dist')
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
  }
  return pdfjs
}

export type LecteurPdfProps = {
  url: string
  /** Nombre de pages connu (dès le chargement). */
  onPages?: (n: number) => void
  /** Pages vues (ensemble cumulé), à chaque changement. */
  onPagesVues?: (vues: number, total: number) => void
  /** Contenu superposé à chaque page (champs à remplir), en coordonnées % de la page. */
  superposition?: (page: number) => ReactNode
  /** Page vers laquelle faire défiler (changement → défilement). */
  allerPage?: number | null
}

/**
 * Affiche un PDF page par page (pdf.js, rendu sur canvas), à la largeur du conteneur ; signale les pages vues
 * (observateur d'intersection) pour n'autoriser la suite qu'après lecture complète.
 */
export function LecteurPdf({ url, onPages, onPagesVues, superposition, allerPage }: LecteurPdfProps) {
  const [doc, setDoc] = useState<DocumentPdf | null>(null)
  const [ratios, setRatios] = useState<number[]>([])
  const [erreur, setErreur] = useState<string | null>(null)
  const conteneur = useRef<HTMLDivElement>(null)
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const pagesRefs = useRef<(HTMLDivElement | null)[]>([])
  const vues = useRef(new Set<number>())
  const rappels = useRef({ onPages, onPagesVues })
  rappels.current = { onPages, onPagesVues }

  // Chargement du document.
  useEffect(() => {
    let annule = false
    let tache: { destroy(): Promise<void> } | null = null
    ;(async () => {
      try {
        const [pdfjs, r] = await Promise.all([chargerPdfJs(), fetch(url, { credentials: 'same-origin' })])
        if (!r.ok) throw new Error(`document indisponible (${r.status})`)
        const data = new Uint8Array(await r.arrayBuffer())
        const chargement = pdfjs.getDocument({ data })
        tache = chargement
        const d = (await chargement.promise) as unknown as DocumentPdf
        if (annule) return
        const rs: number[] = []
        for (let n = 1; n <= d.numPages; n++) {
          const v = (await d.getPage(n)).getViewport({ scale: 1 })
          rs.push(v.height / v.width)
        }
        if (annule) return
        setRatios(rs)
        setDoc(d)
        rappels.current.onPages?.(d.numPages)
      } catch (e) {
        if (!annule) setErreur(e instanceof Error ? e.message : 'lecture impossible')
      }
    })()
    return () => {
      annule = true
      vues.current = new Set()
      void tache?.destroy().catch(() => {})
    }
  }, [url])

  // Rendu des pages à la largeur du conteneur (et à nouveau si la largeur change) : un seul rendu à la fois
  // par canvas (pdf.js refuse deux rendus simultanés), le précédent est annulé.
  useEffect(() => {
    if (!doc || !conteneur.current) return
    let annule = false
    let largeurRendue = 0
    const taches: (TacheRendu | null)[] = []
    let file: Promise<void> = Promise.resolve()
    const rendre = async () => {
      const largeur = conteneur.current?.clientWidth ?? 0
      if (!largeur || largeur === largeurRendue) return
      largeurRendue = largeur
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      for (let n = 1; n <= doc.numPages && !annule; n++) {
        const canvas = canvases.current[n - 1]
        if (!canvas) continue
        try {
          const page = await doc.getPage(n)
          const base = page.getViewport({ scale: 1 })
          const viewport = page.getViewport({ scale: (largeur / base.width) * dpr })
          taches[n - 1]?.cancel()
          canvas.width = Math.floor(viewport.width)
          canvas.height = Math.floor(viewport.height)
          const ctx = canvas.getContext('2d')
          if (!ctx) continue
          const t = page.render({ canvasContext: ctx, viewport })
          taches[n - 1] = t
          await t.promise
        } catch {
          /* rendu annulé (nouvelle largeur) ou document fermé */
        }
      }
    }
    const planifier = () => {
      file = file.then(rendre, rendre)
    }
    planifier()
    const ro = new ResizeObserver(planifier)
    ro.observe(conteneur.current)
    return () => {
      annule = true
      ro.disconnect()
      taches.forEach((t) => t?.cancel())
    }
  }, [doc])

  // Pages vues.
  useEffect(() => {
    if (!doc) return
    const io = new IntersectionObserver(
      (entrees) => {
        let changement = false
        for (const en of entrees) {
          const n = Number((en.target as HTMLElement).dataset.page)
          if (en.isIntersecting && (en.intersectionRatio >= 0.25 || en.boundingClientRect.height > window.innerHeight * 0.9) && !vues.current.has(n)) {
            vues.current.add(n)
            changement = true
          }
        }
        if (changement) rappels.current.onPagesVues?.(vues.current.size, doc.numPages)
      },
      { threshold: [0.25, 0.5] },
    )
    pagesRefs.current.forEach((el) => el && io.observe(el))
    return () => io.disconnect()
  }, [doc])

  useEffect(() => {
    if (allerPage && pagesRefs.current[allerPage - 1]) pagesRefs.current[allerPage - 1]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [allerPage])

  if (erreur) {
    return (
      <div className={`${carte} p-5 text-sm text-[#C42A15]`} role="alert">
        Le document n’a pas pu être affiché ({erreur}). Rechargez la page ou réessayez plus tard.
      </div>
    )
  }

  return (
    <div ref={conteneur} className="flex w-full flex-col gap-3">
      {!doc ? (
        <div className={`${carte} flex items-center justify-center gap-3 p-8 text-sm ${texteDoux}`}>
          <Spinner size="sm" label={null} /> Chargement du document…
        </div>
      ) : null}
      {ratios.map((ratio, i) => (
        <div
          key={i}
          ref={(el) => {
            pagesRefs.current[i] = el
          }}
          data-page={i + 1}
          className="relative w-full bg-white shadow-[0_6px_24px_rgba(31,41,55,0.15)]"
          style={{ aspectRatio: `1 / ${ratio}` }}
          aria-label={`Page ${i + 1} sur ${ratios.length}`}
          role={superposition ? 'group' : 'img'}
        >
          <canvas
            ref={(el) => {
              canvases.current[i] = el
            }}
            className="absolute inset-0 h-full w-full"
          />
          {superposition ? <div className="absolute inset-0">{superposition(i + 1)}</div> : null}
          <span className="pointer-events-none absolute right-2 top-1.5 rounded-full bg-[rgba(31,41,55,0.6)] px-2 py-0.5 text-[10px] font-semibold text-white">
            {i + 1} / {ratios.length}
          </span>
        </div>
      ))}
    </div>
  )
}
