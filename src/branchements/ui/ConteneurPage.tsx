import type { ReactNode } from 'react'

/** Zone de contenu des pages publiques de signature (largeur et marges). 🔌 Adaptez à la mise en page de votre site. */
export function ConteneurPage({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-8 md:px-6 md:py-12">{children}</div>
}
