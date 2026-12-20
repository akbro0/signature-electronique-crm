import type { Metadata } from 'next'
import { ShieldCheck } from 'lucide-react'
import { MARQUE } from '@/marque'
import { VerificationPdf } from '@/signature/client/VerificationPdf'
import { bandeau, surtitre } from '@/signature/client/styles'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const metadata: Metadata = { title: `Vérifier un document · ${MARQUE.nomSign}` }

/** Page publique : dépôt d'un PDF → intègre et scellé par votre clé, ou non reconnu / modifié (route /api/signature/verifier-pdf). */
export default function PageVerifier() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <section className={`${bandeau} flex flex-col gap-2 px-6 py-6`}>
        <span className={surtitre}>Vérification</span>
        <h1 className="m-0 font-heading text-2xl font-bold leading-tight">Vérifier un document signé</h1>
        <p className="m-0 flex items-start gap-2 text-[13px] text-[rgba(255,255,255,0.7)]">
          <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
          {/* ✏️ À REMPLACER : MARQUE.nomSign (src/marque.ts) */}
          Déposez un PDF signé électroniquement avec {MARQUE.nomSign} : nous vérifions qu’il est intact et scellé par notre clé. Le fichier n’est pas conservé.
        </p>
      </section>
      <VerificationPdf />
    </div>
  )
}
