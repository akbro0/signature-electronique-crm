import type { ReactNode } from 'react'
import { ConteneurPage } from '@/branchements/ui/ConteneurPage'

/** Vérification d'un document signé (page publique). 🔌 Importez ici la feuille de style Tailwind de votre site. */
export default function LayoutVerifier({ children }: { children: ReactNode }) {
  return <ConteneurPage>{children}</ConteneurPage>
}
