import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { Link2Off } from 'lucide-react'
import { MARQUE } from '@/marque'
import { db } from '@/branchements/base'
import { JETON_FORMAT, masquerEmail, qualiteSignataire } from '@/signature/regles/signature'
import { env } from '@/branchements/env'
import { versSignataire } from '@/signature/serveur'
import type { ChampPage } from '@/signature/client/api'
import { TelephoneEncadres } from '@/signature/client/TelephoneEncadres'
import { cartePointillee, texteDoux, titre } from '@/signature/client/styles'
import { lireLienSignataire, MESSAGE_DEJA_SIGNE, MESSAGE_PAS_SON_TOUR, messageInactif, nomDuSignataire } from '@/signature/serveur/http'
import { COOKIE_TELEPHONE, depotsDuJeton, etatSessionTelephone, idDessin, lireCookieTelephone, lireImageDessin, messageJetonDessin } from '@/signature/serveur/qr'
import { dossierStockage } from '@/branchements/stockage'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const metadata: Metadata = { title: `Remplir mes encadrés · ${MARQUE.nomSign}` }
export const dynamic = 'force-dynamic'

function Explication({ texte }: { texte: string }) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <section className={`${cartePointillee} flex w-full max-w-xl flex-col items-start gap-3 p-8`}>
        <Link2Off aria-hidden="true" className="h-6 w-6 text-[#4F46E5]" />
        <h1 className={`m-0 ${titre}`}>Code de dessin indisponible</h1>
        <p className={`m-0 max-w-[560px] text-sm ${texteDoux}`}>{texte}</p>
      </section>
    </div>
  )
}

/**
 * Page TÉLÉPHONE ouverte par le QR code UNIQUE : <espace de votre domaine>/signer/<jeton>/dessin/<code>. Elle présente TOUS
 * les encadrés du signataire. Le code court (10 min, lié à l'enveloppe et au signataire) ouvre une session téléphone à
 * usage unique : le premier téléphone la garde (cookie), un autre appareil est refusé ; le même téléphone peut recharger.
 */
export default async function PageDessin({ params }: { params: Promise<{ jeton: string; code: string }> }) {
  const { jeton, code } = await params
  const lien = JETON_FORMAT.test(jeton) ? await lireLienSignataire(jeton) : null
  if (!lien) return <Explication texte="Ce lien est invalide. Scannez à nouveau le QR code affiché sur votre ordinateur." />
  const { e, s, lecture } = lien
  if (!lecture.ok) return <Explication texte={lecture.raison === 'deja_signe' ? MESSAGE_DEJA_SIGNE : lecture.raison === 'pas_son_tour' ? MESSAGE_PAS_SON_TOUR : messageInactif(e, s)} />
  const cookie = lireCookieTelephone((await cookies()).get(COOKIE_TELEPHONE)?.value)
  const etat = await etatSessionTelephone(db(), code, { enveloppeId: e.id, signataireId: idDessin(s) }, cookie)
  if (!etat.ok) return <Explication texte={messageJetonDessin(etat.raison)} />

  // Même téléphone qui recharge la page : ce qu'il a déjà déposé reste affiché.
  const valeurs: Record<string, string> = {}
  if (etat.ouverte) {
    const images = new Map<string, string | null>()
    for (const d of await depotsDuJeton(db(), e.id, etat.jeton.id)) {
      if (d.sha && !images.has(d.sha)) images.set(d.sha, await lireImageDessin(dossierStockage(env().STORAGE_DIR), d.sha))
      const v = d.sha ? images.get(d.sha) : d.valeur
      if (typeof v === 'string') valeurs[d.champ] = v
    }
  }
  const forme = versSignataire(s)
  return (
    <TelephoneEncadres
      jeton={jeton}
      code={code}
      ouverte={etat.ouverte}
      valeursInitiales={valeurs}
      infos={{
        document: { titre: e.titre, ref: e.ref, pages: e.pages },
        signataire: { nom: nomDuSignataire(s), email: masquerEmail(s.email), qualite: qualiteSignataire(forme), rang: Math.max(0, lien.signataires.findIndex((x) => x.id === s.id)) },
        champs: lien.champs as ChampPage[],
        expireLe: etat.jeton.expireLe.toISOString(),
      }}
    />
  )
}
