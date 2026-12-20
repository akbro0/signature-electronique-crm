'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, Check, FileText } from 'lucide-react'
import { Spinner } from '@/branchements/ui'
import { estDessine } from '@/signature/regles/champs-signature'
import { couleurSignataire } from '@/signature/regles/signataires'
import { dateSignature } from '@/signature/regles/signature'
import { MARQUE } from '@/marque'
import { EnteteRestants } from '@/signature/client/Ancrages'
import { appelSignature, urlDocument, type ChampPage } from '@/signature/client/api'
import { Encadre, StylesEncadres } from '@/signature/client/Encadre'
import { LecteurPdf } from '@/signature/client/LecteurPdf'
import { PadDessin } from '@/signature/client/PadDessin'
import { appliquerValeur, compteursRestants, elementsAFaire, erreurSaisie, estRempli, libelleType, messageApposition, restants, type CompteurType } from '@/signature/client/remplissage'
import { consigneSaisie, SaisieTexte } from '@/signature/client/SaisieTexte'
import { boutonContour, boutonPrincipal, carte, cartePointillee, pastilleCyan, pastilleVerte, surtitre, texteDoux, titre } from '@/signature/client/styles'

export type InfosTelephone = {
  document: { titre: string; ref: string; pages: number | null }
  signataire: { nom: string; email: string; qualite: string; rang: number }
  /** TOUS les encadrés du signataire. */
  champs: ChampPage[]
  expireLe: string
}

type Etat = 'ouverture' | 'saisie' | 'ferme'

/**
 * Page TÉLÉPHONE ouverte par le QR code UNIQUE : TOUS les encadrés du signataire, en liste (signature, initiales, mention,
 * nom, date automatique, cases, texte, qualité), chacun avec son libellé en grosses capitales grises. Un dessin d'initiales
 * remplit tous les paraphes. Chaque élément validé part aussitôt au serveur : l'ordinateur l'affiche en direct, puis le
 * signataire y relit tout et signe. Quand TOUT est rempli, la page laisse place à une page de fin (grande coche, « Continuez
 * sur votre ordinateur ») : la session téléphone est terminée, aucune action n'y reste (aussi au rechargement).
 */
export function TelephoneEncadres({ jeton, code, ouverte, valeursInitiales, infos }: { jeton: string; code: string; ouverte: boolean; valeursInitiales: Record<string, string>; infos: InfosTelephone }) {
  const [etat, setEtat] = useState<Etat>(ouverte ? 'saisie' : 'ouverture')
  const [erreur, setErreur] = useState<string | null>(null)
  const [valeurs, setValeurs] = useState<Record<string, string>>(valeursInitiales)
  const [ouvert, setOuvert] = useState<string | null>(null)
  const [texte, setTexte] = useState('')
  const [erreurSaisieTexte, setErreurSaisieTexte] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  const [apercu, setApercu] = useState(false)
  const [surbrillance, setSurbrillance] = useState<string | null>(null)
  const demande = useRef(false)
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null)
  const couleur = couleurSignataire(infos.signataire.rang)
  const champs = infos.champs
  const elements = useMemo(() => elementsAFaire(champs), [champs])
  const compteurs = useMemo(() => compteursRestants(champs, valeurs), [champs, valeurs])
  const manquants = restants(champs, valeurs)

  // Ouverture de la session téléphone (usage unique : ce téléphone la garde, cookie HttpOnly).
  useEffect(() => {
    if (etat !== 'ouverture' || demande.current) return
    demande.current = true
    void appelSignature(jeton, `dessin/${encodeURIComponent(code)}`, { action: 'ouvrir' }).then((r) => {
      if (r.ok) return setEtat('saisie')
      setErreur(r.message)
      setEtat('ferme')
    })
  }, [etat, jeton, code])
  useEffect(() => () => void (minuterie.current && clearTimeout(minuterie.current)), [])
  // Page de fin : affichée depuis le haut (la liste des encadrés pouvait être défilée).
  const termine = etat === 'saisie' && !manquants.length
  useEffect(() => {
    if (termine) window.scrollTo({ top: 0 })
  }, [termine])

  const elementDe = (cle: string) => elements.find((e) => e.cle === cle)
  const ouvrir = (cle: string) => {
    const el = elementDe(cle)
    if (!el) return
    const c = el.champs[0]!
    setErreur(null)
    setErreurSaisieTexte(null)
    if (c.type === 'date') return
    if (c.type === 'case') return void deposer(c, valeurs[c.id] === 'oui' ? '' : 'oui')
    if (!estDessine(c.type)) setTexte(valeurs[c.id] || (c.type === 'nom' ? infos.signataire.nom : c.type === 'qualite' ? infos.signataire.qualite : ''))
    setOuvert((o) => (o === cle ? null : cle))
  }

  /** Dépôt d'un encadré (un dessin remplit tous les champs de son type) ; puis l'élément suivant s'ouvre. */
  const deposer = async (c: ChampPage, valeur: string) => {
    setEnvoi(true)
    setErreur(null)
    const r = await appelSignature<{ champs: string[] }>(jeton, `dessin/${encodeURIComponent(code)}`, { action: 'deposer', champ: c.id, valeur })
    setEnvoi(false)
    if (!r.ok) {
      if (r.status === 410 || r.status === 404) setEtat('ferme')
      if (estDessine(c.type) || c.type === 'case') return setErreur(r.message)
      return setErreurSaisieTexte(r.message)
    }
    const suite = appliquerValeur(champs, valeurs, c, valeur)
    setValeurs(suite)
    // Élément suivant encore vide (un par un), sinon tout est fermé.
    const prochain = elements.find((e) => e.type !== 'date' && e.type !== 'case' && e.champs.some((x) => !estRempli(x, suite)))
    setOuvert(prochain ? prochain.cle : null)
    if (prochain && !estDessine(prochain.type)) {
      const p = prochain.champs[0]!
      setTexte(suite[p.id] || (p.type === 'nom' ? infos.signataire.nom : p.type === 'qualite' ? infos.signataire.qualite : ''))
    }
    setErreurSaisieTexte(null)
  }

  const validerTexte = (c: ChampPage) => {
    const message = erreurSaisie(c.type, texte)
    if (message) return setErreurSaisieTexte(message)
    void deposer(c, texte.trim())
  }

  const montrer = (c: CompteurType) => {
    const el = elements.find((e) => e.champs.some((x) => x.id === c.premier))
    if (!el) return
    document.querySelector(`[data-element="${CSS.escape(el.cle)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setSurbrillance(el.champs[0]!.id)
    if (minuterie.current) clearTimeout(minuterie.current)
    minuterie.current = setTimeout(() => setSurbrillance(null), 2000)
  }

  const d = infos.document
  if (etat === 'ferme') {
    return (
      <section className={`${cartePointillee} flex flex-col items-start gap-2 p-6`}>
        <h1 className={`m-0 ${titre}`}>Code de dessin indisponible</h1>
        <p role="alert" className={`m-0 text-sm ${texteDoux}`}>
          {erreur ?? 'Ce code n’est plus actif.'}
        </p>
        <p className={`m-0 text-sm ${texteDoux}`}>Retournez sur votre ordinateur pour afficher un nouveau code, ou remplissez-y directement vos encadrés à la souris.</p>
      </section>
    )
  }
  if (etat === 'ouverture') {
    return (
      <p className={`m-0 flex items-center gap-2 text-sm ${texteDoux}`}>
        <Spinner size="sm" label={null} /> Ouverture…
      </p>
    )
  }

  // Fin du parcours téléphone : tous les encadrés sont validés.
  if (!manquants.length) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <section className={`${carte} flex w-full max-w-xl flex-col items-center gap-4 px-6 py-10 text-center`} data-telephone-termine>
          <span aria-hidden="true" className="inline-flex h-24 w-24 items-center justify-center rounded-full bg-[rgba(22,163,74,0.12)] text-[#15803D]">
            <Check className="h-14 w-14" strokeWidth={2.5} />
          </span>
          <h1 className={`m-0 ${titre}`}>Merci ! Vos signatures sont enregistrées.</h1>
          <p className="m-0 max-w-[420px] text-base text-[#1F2937]">Continuez sur votre ordinateur pour relire le document et finaliser la signature.</p>
          <p className={`m-0 text-[13px] ${texteDoux}`}>
            {d.titre}
            {d.ref ? ` · ${d.ref}` : ''} · {infos.signataire.nom}
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <StylesEncadres />
      <EnteteRestants compteurs={compteurs} couleur={couleur} onAller={montrer} />
      <section className={`${carte} flex flex-col gap-3 p-4`}>
        {/* ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign */}
        <span className={surtitre}>{`Signature électronique simple · ${MARQUE.nomSign}`}</span>
        <h1 className={`m-0 ${titre}`}>Signez de manière manuscrite sur votre téléphone</h1>
        <p className={`m-0 text-[13px] ${texteDoux}`}>
          {d.titre}
          {d.ref ? ` · ${d.ref}` : ''} · {infos.signataire.nom}
          {infos.signataire.qualite ? ` · ${infos.signataire.qualite}` : ''}
        </p>
        <p className={`m-0 text-[13px] ${texteDoux}`}>Chaque élément validé apparaît aussitôt sur votre ordinateur. Vous y relirez tout avant de signer.</p>
        <button type="button" className={`inline-flex min-h-11 items-center gap-2 self-start text-xs underline-offset-2 hover:underline ${texteDoux}`} aria-expanded={apercu} onClick={() => setApercu((v) => !v)}>
          <FileText aria-hidden="true" className="h-3.5 w-3.5" /> {apercu ? 'Masquer l’aperçu du document' : 'Voir l’aperçu du document'}
        </button>
      </section>

      {apercu ? <LecteurPdf url={urlDocument(jeton)} /> : null}

      {erreur ? (
        <p role="alert" className="m-0 rounded-xl bg-[rgba(220,38,38,0.08)] px-4 py-3 text-sm font-medium text-[#C42A15]">
          {erreur}
        </p>
      ) : null}

      <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Vos encadrés">
        {elements.map((el) => {
          const c = el.champs[0]!
          const rempli = el.champs.every((x) => estRempli(x, valeurs))
          const estOuvert = ouvert === el.cle
          const apposition = messageApposition(el.type, el.champs.length)
          const hauteur = estDessine(el.type) ? (el.type === 'paraphe' ? 'h-20 w-40' : 'h-24 w-full') : el.type === 'case' ? 'h-11 w-11' : 'h-12 w-full'
          return (
            <li key={el.cle} data-element={el.cle} className={`${carte} flex flex-col gap-2 p-3`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#1F2937]">
                  {libelleType(el.type)}
                  <span className={`font-normal ${texteDoux}`}> · {el.champs.length > 1 ? `${el.champs.length} pages` : `p. ${c.page}`}</span>
                </span>
                {rempli ? (
                  <span className={pastilleVerte}>
                    <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" /> {el.type === 'date' ? 'Automatique' : 'Envoyé'}
                  </span>
                ) : null}
              </div>
              {apposition ? <p className={`${pastilleCyan} m-0 self-start !whitespace-normal`}>{apposition}</p> : null}
              <Encadre
                champ={c}
                valeur={c.type === 'date' ? dateSignature() : (valeurs[c.id] ?? '')}
                rempli={rempli}
                couleur={couleur}
                surbrillance={surbrillance === c.id}
                inactif={c.type === 'date' || envoi}
                onClick={() => ouvrir(el.cle)}
                className={hauteur}
              />
              {estOuvert && estDessine(el.type) ? (
                <div className="flex flex-col gap-2 pt-1">
                  <PadDessin type={el.type === 'paraphe' ? 'paraphe' : 'signature'} cle={el.cle} occupe={envoi} onValider={(png) => void deposer(c, png)} libelleValider={el.type === 'paraphe' ? 'Valider mes initiales' : 'Valider ma signature'} />
                </div>
              ) : null}
              {estOuvert && !estDessine(el.type) && el.type !== 'case' && el.type !== 'date' ? (
                <div className="flex flex-col gap-2 pt-1">
                  {consigneSaisie(el.type) ? <p className={`m-0 text-[13px] ${texteDoux}`}>{consigneSaisie(el.type)}</p> : null}
                  <SaisieTexte type={el.type} valeur={texte} erreur={erreurSaisieTexte} onChange={(v) => { setTexte(v); if (erreurSaisieTexte) setErreurSaisieTexte(null) }} onValider={() => validerTexte(c)} />
                  <div className="flex gap-2">
                    <button type="button" className={boutonContour} onClick={() => setOuvert(null)}>
                      Annuler
                    </button>
                    <button type="button" className={boutonPrincipal} disabled={envoi} onClick={() => validerTexte(c)}>
                      {envoi ? <Spinner size="sm" label={null} /> : null} Valider
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
