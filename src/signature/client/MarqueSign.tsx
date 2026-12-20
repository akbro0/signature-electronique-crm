import Image from 'next/image'
import { ShieldCheck } from 'lucide-react'
import { MARQUE } from '@/marque'
import { MENTION_LEGALE, NIVEAU } from '@/signature/contrat-complet'
import { bandeau, marqueSign, piedSign, surtitre } from '@/signature/client/styles'

/**
 * Marque de l'outil de signature (MARQUE.nomSign) : logo + nom de l'entreprise + « Sign » en cyan.
 * Utilisée dans le bandeau (haut de toutes les pages de signature) et dans le pied de page. Vocabulaire :
 * « Signature électronique simple · <nom de l'outil> » ; jamais « avancée » ni « qualifiée ».
 */
export function MarqueSign({ taille = 'md', sombre = true }: { taille?: 'sm' | 'md' | 'lg'; sombre?: boolean }) {
  const px = taille === 'lg' ? 48 : taille === 'sm' ? 28 : 36
  const texte = taille === 'lg' ? 'text-3xl' : taille === 'sm' ? 'text-lg' : 'text-2xl'
  return (
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
    <span className="inline-flex items-center gap-2.5" aria-label={MARQUE.nomSign}>
      {/* ✏️ À REMPLACER : votre logo (public/logo-a-remplacer.png, carré, 320 px) */}
      <Image src="/logo-a-remplacer.png" width={px} height={px} alt="" unoptimized className="shrink-0 rounded-full bg-white" />
      <span className={`inline-flex items-baseline gap-1.5 leading-none ${texte}`}>
        {/* ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple */}
        <span className={`font-heading font-bold tracking-tight ${sombre ? 'text-white' : 'text-[#1F2937]'}`}>{MARQUE.nom}</span>
        <span className={marqueSign}>Sign</span>
      </span>
    </span>
  )
}

/** Bandeau sombre en tête des pages de signature. */
export function BandeauSign() {
  return (
    <div className={`${bandeau} flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6`}>
      <MarqueSign />
      <p className="m-0 flex items-center gap-2">
        <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-[#4F46E5]" />
        <span className={surtitre}>Signature électronique simple</span>
      </p>
    </div>
  )
}

/** Pied de page des pages de signature : niveau, mention légale, marque. */
export function PiedSign() {
  return (
    <footer className={`${piedSign} mt-6 flex flex-col gap-3 px-5 py-5 text-xs sm:px-6`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <MarqueSign taille="sm" />
        <span className="font-semibold text-white">{NIVEAU}</span>
      </div>
      <p className="m-0 leading-relaxed">{MENTION_LEGALE}</p>
    </footer>
  )
}
