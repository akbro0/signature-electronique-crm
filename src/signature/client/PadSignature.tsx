'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/branchements/ui'
import { appareilTactile, PadDessin } from '@/signature/client/PadDessin'
import { messageApposition } from '@/signature/client/remplissage'
import { boutonContour, pastilleCyan } from '@/signature/client/styles'

export type PadSignatureProps = {
  open: boolean
  type: 'signature' | 'paraphe'
  /** Nombre de champs de ce type du signataire : le même dessin les remplit tous. */
  nombre?: number
  occupe?: boolean
  /** Erreur d'envoi du dessin : affichée dans la fenêtre. */
  erreur?: string | null
  onClose: () => void
  /** Dessin validé (PNG, data URL) sur CET appareil. */
  onValider: (png: string) => void
}

/**
 * Fenêtre de dessin de la signature (ou des initiales). Le dessin est OBLIGATOIRE : signature manuscrite sur téléphone, souris ou pavé
 * tactile sur ordinateur. Les initiales (et la signature) se dessinent UNE fois : elles remplissent tous les champs du
 * même type du signataire. Sur ordinateur, le QR code unique (recommandé) est proposé au-dessus du document, pas ici.
 */
export function PadSignature({ open, type, nombre = 1, occupe = false, erreur = null, onClose, onValider }: PadSignatureProps) {
  const [tactile, setTactile] = useState(true)
  const [cle, setCle] = useState(0)

  useEffect(() => {
    if (open) {
      setTactile(appareilTactile())
      setCle((k) => k + 1)
    }
  }, [open])

  const apposition = messageApposition(type, nombre)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={type === 'paraphe' ? 'Vos initiales' : 'Votre signature'}
      description={
        type === 'paraphe'
          ? `Dessinez vos initiales${tactile ? '' : ' à la souris ou au pavé tactile'}, puis validez.`
          : `Dessinez votre signature${tactile ? '' : ' à la souris ou au pavé tactile'}, puis validez. Le dessin est obligatoire.`
      }
      mobile="sheet"
      size="md"
      footer={
        <button type="button" className={boutonContour} onClick={onClose} disabled={occupe}>
          Annuler
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        {apposition ? (
          <p className={`${pastilleCyan} m-0 self-start !whitespace-normal`} data-apposition>
            {apposition}
          </p>
        ) : null}
        <PadDessin type={type} cle={cle} occupe={occupe} onValider={onValider} libelleValider={type === 'paraphe' ? 'Valider mes initiales' : 'Valider cette signature'} />
        {erreur ? (
          <p role="alert" className="m-0 rounded-xl bg-[rgba(220,38,38,0.08)] px-3 py-2 text-sm font-medium text-[#C42A15]">
            {erreur}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}
