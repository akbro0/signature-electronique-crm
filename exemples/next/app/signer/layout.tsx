// 🔌 Importez ici la feuille de style Tailwind de votre application (ex. import '../globals.css').
import { BandeauSign, PiedSign } from '@/signature/client/MarqueSign'
import { ConteneurPage } from '@/branchements/ui/ConteneurPage'

/** Coque des pages de signature (<espace de votre domaine>/signer/…) : bandeau et pied de page de l'outil (MARQUE.nomSign) autour du parcours. */
export default function LayoutSigner({ children }: { children: React.ReactNode }) {
  return (
    <ConteneurPage>
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4">
        <BandeauSign />
        <div className="flex flex-1 flex-col">{children}</div>
        <PiedSign />
      </div>
    </ConteneurPage>
  )
}
