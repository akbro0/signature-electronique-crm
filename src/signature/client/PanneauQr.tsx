'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, MousePointer2, Smartphone } from 'lucide-react'
import { Spinner } from '@/branchements/ui'
import { appelSignature, lireEtatDessin, PERIODE_SONDAGE_MS, type EtatDessin, type ReponseQr } from '@/signature/client/api'
import { boutonContour, carte, pastilleCyan, pastilleRouge, pastilleVerte, texteDoux, titre } from '@/signature/client/styles'

type EtatQr = { statut: 'chargement' } | { statut: 'affiche'; qr: ReponseQr; connecte: boolean } | { statut: 'expire' } | { statut: 'erreur'; message: string }

export type PanneauQrProps = {
  jeton: string
  /** Dépôts du téléphone (en direct) : chaque valeur s'applique à ses champs. */
  onDepots: (depots: EtatDessin['depots']) => void
  /** Session de signature expirée (401). */
  onSessionExpiree: () => void
  /** Aller au premier encadré à remplir (option souris). */
  onPremierEncadre?: () => void
}

/**
 * ORDINATEUR — QR code UNIQUE, recommandation n° 1 : affiché d'emblée, gros ; un seul scan ouvre sur le téléphone une
 * page avec TOUS les encadrés du signataire. Chaque élément validé sur le téléphone apparaît aussitôt sur le document
 * (sondage court de 1,5 s). La signature à la souris est repliée dessous (« Signer plutôt à la souris »).
 */
export function PanneauQr({ jeton, onDepots, onSessionExpiree, onPremierEncadre }: PanneauQrProps) {
  const [qr, setQr] = useState<EtatQr>({ statut: 'chargement' })
  const [souris, setSouris] = useState(false)
  const demande = useRef(false)
  const rappels = useRef({ onDepots, onSessionExpiree })
  rappels.current = { onDepots, onSessionExpiree }

  const afficherQr = useCallback(async () => {
    setQr({ statut: 'chargement' })
    const r = await appelSignature<ReponseQr>(jeton, 'qr', {})
    if (!r.ok) {
      if (r.status === 401) rappels.current.onSessionExpiree()
      return setQr({ statut: 'erreur', message: r.message })
    }
    setQr({ statut: 'affiche', qr: r.data, connecte: false })
  }, [jeton])

  useEffect(() => {
    if (demande.current) return
    demande.current = true
    void afficherQr()
  }, [afficherQr])

  // Sondage court tant que le code est affiché : dépôts du téléphone depuis le dernier événement relevé.
  const code = qr.statut === 'affiche' ? qr.qr.code : null
  useEffect(() => {
    if (!code) return
    let actif = true
    let depuis = 0
    let minuterie: ReturnType<typeof setTimeout> | null = null
    const tour = async () => {
      if (!actif) return
      const r = await lireEtatDessin(jeton, code, depuis)
      if (!actif) return
      if (r.ok) {
        depuis = Math.max(depuis, r.data.dernier)
        if (r.data.depots.length) rappels.current.onDepots(r.data.depots)
        if (r.data.fin === 'expire') return setQr({ statut: 'expire' })
        if (r.data.connecte) setQr((q) => (q.statut === 'affiche' && !q.connecte ? { ...q, connecte: true } : q))
      } else if (r.status === 401) {
        rappels.current.onSessionExpiree()
        return setQr({ statut: 'erreur', message: 'Votre session de signature a expiré : demandez un nouveau code.' })
      } else if (r.status !== 0) return setQr({ statut: 'erreur', message: r.message })
      minuterie = setTimeout(() => void tour(), PERIODE_SONDAGE_MS)
    }
    minuterie = setTimeout(() => void tour(), PERIODE_SONDAGE_MS)
    return () => {
      actif = false
      if (minuterie) clearTimeout(minuterie)
    }
  }, [code, jeton])

  return (
    <section className={`${carte} flex flex-col gap-4 p-5`} data-qr-recommande aria-labelledby="titre-qr">
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
        <div className="flex h-[200px] w-[200px] shrink-0 items-center justify-center rounded-2xl border border-[rgba(79,70,229,0.15)] bg-white">
          {qr.statut === 'affiche' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr.qr.image} alt="QR code à scanner avec votre téléphone pour signer de manière manuscrite" width={200} height={200} className="h-[200px] w-[200px] rounded-2xl" data-qr-url={qr.qr.url} />
          ) : qr.statut === 'chargement' ? (
            <Spinner size="md" label="Préparation du code…" />
          ) : (
            <Smartphone aria-hidden="true" className="h-10 w-10 text-[rgba(31,41,55,0.25)]" />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <span className={`${pastilleVerte} self-start`}>Recommandé</span>
          <h2 id="titre-qr" className={`m-0 ${titre}`}>
            Scannez avec votre téléphone pour signer de manière manuscrite — recommandé
          </h2>
          <p className={`m-0 text-[13px] ${texteDoux}`}>
            Un seul code pour tous vos encadrés (signature, initiales, mentions…). Chaque élément validé sur le téléphone apparaît aussitôt sur le document
            ci-dessous ; vous relirez tout ici avant de signer.
          </p>
          {qr.statut === 'affiche' ? (
            qr.connecte ? (
              <span className={`${pastilleVerte} self-start`} data-telephone-connecte>
                <Smartphone aria-hidden="true" className="h-3.5 w-3.5" /> Téléphone connecté · mise à jour en direct
              </span>
            ) : (
              <span className={`${pastilleCyan} self-start`}>
                <Spinner size="sm" label={null} /> En attente de votre téléphone…
              </span>
            )
          ) : null}
          {qr.statut === 'affiche' ? <p className={`m-0 text-xs ${texteDoux}`}>Code valable {qr.qr.validiteMin} minutes, pour un seul téléphone.</p> : null}
          {qr.statut === 'expire' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className={pastilleRouge}>Code expiré</span>
              <button type="button" className={boutonContour} onClick={() => void afficherQr()}>
                Afficher un nouveau code
              </button>
            </div>
          ) : null}
          {qr.statut === 'erreur' ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="m-0 text-xs font-medium text-[#C42A15]">
                {qr.message}
              </p>
              <button type="button" className={boutonContour} onClick={() => void afficherQr()}>
                Réessayer
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-[rgba(79,70,229,0.1)] pt-3" data-option-souris>
        <button
          type="button"
          className={`inline-flex min-h-11 items-center gap-2 self-start text-left text-[13px] font-semibold text-[#3730A3] underline-offset-2 hover:underline`}
          aria-expanded={souris}
          aria-controls="option-souris"
          onClick={() => setSouris((v) => !v)}
        >
          <MousePointer2 aria-hidden="true" className="h-4 w-4 shrink-0" />
          Signer plutôt à la souris
          <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${souris ? 'rotate-180' : ''}`} />
        </button>
        {souris ? (
          <div id="option-souris" className="flex flex-col items-start gap-2">
            <p className={`m-0 text-[13px] ${texteDoux}`}>
              Cliquez sur chaque encadré du document pour le remplir à la souris ou au pavé tactile. Vos initiales ne se dessinent qu’une fois : elles remplissent
              tous vos paraphes.
            </p>
            {onPremierEncadre ? (
              <button type="button" className={boutonContour} onClick={onPremierEncadre}>
                Aller au premier encadré
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
