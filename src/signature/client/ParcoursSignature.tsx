'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, Download, FileText, Mail, PenLine, ShieldCheck, Users, XCircle } from 'lucide-react'
import { Modal, Spinner } from '@/branchements/ui'
import { estDessine } from '@/signature/regles/champs-signature'
import { couleurSignataire } from '@/signature/regles/signataires'
import { COMMENTAIRE_REFUS_MAX, dateSignature, LIBELLES_CHAMPS, validerRefus } from '@/signature/regles/signature'
import { CODE_ESSAIS_MAX } from '@/signature/contrat'
import { MARQUE } from '@/marque'
import { MOTIFS_REFUS, type MotifRefus } from '@/signature/contrat-complet'
import { EnteteRestants, PiedFixe, ReservePied } from '@/signature/client/Ancrages'
import { appelSignature, urlDocument, urlSigne, type ChampPage, type EtatDessin, type InfosSignature, type ReponseSigner } from '@/signature/client/api'
import { Encadre, StylesEncadres } from '@/signature/client/Encadre'
import { LecteurPdf } from '@/signature/client/LecteurPdf'
import { appareilTactile } from '@/signature/client/PadDessin'
import { PadSignature } from '@/signature/client/PadSignature'
import { PanneauQr } from '@/signature/client/PanneauQr'
import { appliquerValeur, compteursRestants, erreurSaisie, estRempli, restants, type CompteurType } from '@/signature/client/remplissage'
import { consigneSaisie, SaisieTexte } from '@/signature/client/SaisieTexte'
import { bandeau, boutonContour, boutonCyan, boutonPrincipal, carte, cartePointillee, champ, pastilleCyan, pastilleVerte, surtitre, texteDoux, titre } from '@/signature/client/styles'

type Etape = 'presentation' | 'lecture' | 'code' | 'champs' | 'consentement' | 'confirmation' | 'refuse'

const ETAPES: { id: Etape; label: string }[] = [
  { id: 'presentation', label: 'Présentation' },
  { id: 'lecture', label: 'Lecture' },
  { id: 'code', label: 'Code' },
  { id: 'champs', label: 'Champs' },
  { id: 'consentement', label: 'Signature' },
]

type EtatRefus = { ouvert: boolean; motif: MotifRefus | ''; commentaire: string; confirme: boolean }
const REFUS_FERME: EtatRefus = { ouvert: false, motif: '', commentaire: '', confirme: false }

export type ParcoursSignatureProps = { jeton: string; infos: InfosSignature }

/**
 * Parcours du signataire : présentation → lecture → code → champs (dessin obligatoire) → consentement → confirmation.
 * La page ne reçoit que les champs DU signataire (enveloppe à plusieurs signataires) ; le refus est motivé ; le QR code n'est qu'une option du pad.
 */
export function ParcoursSignature({ jeton, infos: initiales }: ParcoursSignatureProps) {
  const [infos, setInfos] = useState(initiales)
  const [etape, setEtape] = useState<Etape>('presentation')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [pagesVues, setPagesVues] = useState({ vues: 0, total: initiales.document.pages ?? 0 })
  const [codeEnvoye, setCodeEnvoye] = useState<{ destinataire: string; validiteMin: number } | null>(null)
  const [code, setCode] = useState('')
  const [bloqueSec, setBloqueSec] = useState(0)
  const [valeurs, setValeurs] = useState<Record<string, string>>({})
  const [edition, setEdition] = useState<ChampPage | null>(null)
  const [texteEdite, setTexteEdite] = useState('')
  /** Erreur de la saisie en cours : affichée DANS la fenêtre de saisie, pas sur la page. */
  const [erreurEdition, setErreurEdition] = useState<string | null>(null)
  const [consent, setConsent] = useState(false)
  const [refus, setRefus] = useState<EtatRefus>(REFUS_FERME)
  const [resultat, setResultat] = useState<ReponseSigner | null>(null)
  const [surbrillance, setSurbrillance] = useState<string | null>(null)
  /** Appareil tactile (téléphone) : dessin manuscrit direct, pas de QR code. Ordinateur : QR code recommandé en premier. */
  const [tactile, setTactile] = useState<boolean | null>(null)
  const haut = useRef<HTMLDivElement>(null)
  const minuterieSurbrillance = useRef<ReturnType<typeof setTimeout> | null>(null)
  const champs = infos.document.champs
  const couleur = couleurSignataire(infos.signataire.rang ?? 0)

  useEffect(() => {
    setTactile(appareilTactile())
    return () => {
      if (minuterieSurbrillance.current) clearTimeout(minuterieSurbrillance.current)
    }
  }, [])

  // Ouverture : journal « ouverture » (adresse, appareil) et données à jour ; le signataire (qualité, id) reste celui de la page.
  useEffect(() => {
    void appelSignature<Partial<InfosSignature>>(jeton, 'ouvrir').then((r) => {
      if (r.ok) setInfos((i) => ({ ...i, ...r.data, signataire: { ...i.signataire, ...(r.data.signataire ?? {}) }, document: { ...i.document, ...(r.data.document ?? {}), champs: i.document.champs }, expediteur: i.expediteur }))
    })
  }, [jeton])

  useEffect(() => {
    if (bloqueSec <= 0) return
    const t = setTimeout(() => setBloqueSec((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [bloqueSec])

  const aller = useCallback((e: Etape) => {
    setErreur(null)
    setEtape(e)
    haut.current?.scrollIntoView({ block: 'start' })
  }, [])

  const lectureComplete = infos.lectureComplete || (pagesVues.total > 0 && pagesVues.vues >= pagesVues.total)

  const terminerLecture = async () => {
    setOccupe(true)
    const r = await appelSignature(jeton, 'lecture')
    setOccupe(false)
    if (!r.ok) return setErreur(r.message)
    setInfos((i) => ({ ...i, lectureComplete: true }))
    aller('code')
  }

  const demanderCode = async () => {
    setOccupe(true)
    setErreur(null)
    const r = await appelSignature<{ destinataire: string; validiteMin: number }>(jeton, 'code')
    setOccupe(false)
    if (!r.ok) {
      if (r.status === 429) setBloqueSec(Number(r.data.reessayerDansSec) || 60)
      return setErreur(r.message)
    }
    setCode('')
    setCodeEnvoye({ destinataire: r.data.destinataire, validiteMin: r.data.validiteMin })
  }

  const verifierCode = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) return setErreur('Saisissez les 6 chiffres du code.')
    setOccupe(true)
    setErreur(null)
    const r = await appelSignature(jeton, 'verifier', { code })
    setOccupe(false)
    if (!r.ok) {
      if (r.status === 429) {
        setBloqueSec(Number(r.data.reessayerDansSec) || 60)
        return setErreur('Trop de codes incorrects : la saisie est bloquée quelques minutes. Vous pourrez ensuite demander un nouveau code.')
      }
      if (r.status === 410) setCodeEnvoye(null)
      return setErreur(r.message)
    }
    aller('champs')
  }

  // Champs : valeurs du signataire (date remplie automatiquement, qualité proposée, validées par le serveur).
  const valeurDe = (c: ChampPage) => (c.type === 'date' ? dateSignature() : (valeurs[c.id] ?? ''))
  const manquants = useMemo(() => restants(champs, valeurs), [champs, valeurs])
  const compteurs = useMemo(() => compteursRestants(champs, valeurs), [champs, valeurs])
  const remplis = champs.length - manquants.length

  const sessionExpiree = useCallback(() => {
    setEdition(null)
    setCodeEnvoye(null)
    aller('code')
    setErreur('Votre session de signature a expiré : demandez un nouveau code.')
  }, [aller])

  /** Défile jusqu'à l'encadré et le met en évidence 2 s (pulsation, couleur du signataire) ; il n'est PAS rempli. */
  const montrerChamp = useCallback((id: string) => {
    document.querySelector(`[data-champ="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setSurbrillance(id)
    if (minuterieSurbrillance.current) clearTimeout(minuterieSurbrillance.current)
    minuterieSurbrillance.current = setTimeout(() => setSurbrillance(null), 2000)
  }, [])
  const allerAuManquant = (c: CompteurType) => montrerChamp(c.premier)

  /** Ce que le téléphone a validé (QR code unique) : appliqué aussitôt aux encadrés du document. */
  const recevoirDepots = useCallback((depots: EtatDessin['depots']) => {
    const ids = new Set(champs.map((c) => c.id))
    setValeurs((v) => {
      const suite = { ...v }
      for (const d of depots) for (const id of d.champs) if (ids.has(id)) suite[id] = d.valeur
      return suite
    })
  }, [champs])

  const ouvrirChamp = (c: ChampPage) => {
    setErreur(null)
    setErreurEdition(null)
    if (c.type === 'date') return
    if (c.type === 'case') return setValeurs((v) => appliquerValeur(champs, v, c, v[c.id] === 'oui' ? '' : 'oui'))
    if (c.type === 'nom' && !valeurs[c.id]) setTexteEdite(infos.signataire.nom)
    else if (c.type === 'qualite' && !valeurs[c.id]) setTexteEdite(infos.signataire.qualite)
    else setTexteEdite(valeurs[c.id] ?? '')
    setEdition(c)
  }
  const fermerEdition = () => {
    setEdition(null)
    setErreurEdition(null)
  }
  const validerTexte = () => {
    if (!edition) return
    const v = texteEdite.trim()
    const message = erreurSaisie(edition.type, v)
    if (message) return setErreurEdition(message)
    setValeurs((x) => appliquerValeur(champs, x, edition, v))
    fermerEdition()
  }

  /** Dessin validé dans le pad (cet appareil) : envoyé au serveur (stocké par empreinte, un « dessin_valide » par champ), puis appliqué à TOUS les champs du même type. */
  const validerDessin = async (png: string) => {
    if (!edition) return
    const c = edition
    setOccupe(true)
    const r = await appelSignature(jeton, 'dessin', { image: png, type: c.type === 'paraphe' ? 'paraphe' : 'signature' })
    setOccupe(false)
    if (!r.ok) {
      if (r.status === 401) return sessionExpiree()
      return setErreurEdition(r.message)
    }
    setValeurs((v) => appliquerValeur(champs, v, c, png))
    fermerEdition()
  }

  const signer = async () => {
    if (!consent) return setErreur('Cochez la case de consentement pour signer.')
    setOccupe(true)
    setErreur(null)
    const r = await appelSignature<ReponseSigner>(jeton, 'signer', { champs: champs.map((c) => ({ id: c.id, valeur: valeurDe(c) })), consentement: true })
    setOccupe(false)
    if (!r.ok) {
      if (r.status === 401) {
        setCodeEnvoye(null)
        aller('code')
        return setErreur('Votre session de signature a expiré : demandez un nouveau code.')
      }
      if (r.status === 400) aller('champs')
      return setErreur(r.message)
    }
    setResultat(r.data)
    aller('confirmation')
  }

  const confirmerRefus = async () => {
    const controle = validerRefus({ motif: refus.motif, commentaire: refus.commentaire })
    if (!controle.ok) return setErreur(controle.message)
    if (!refus.confirme) return setErreur('Cochez la case de confirmation pour enregistrer votre refus.')
    setOccupe(true)
    setErreur(null)
    const r = await appelSignature(jeton, 'refuser', { motif: controle.motif, commentaire: controle.commentaire })
    setOccupe(false)
    if (!r.ok) return setErreur(r.message)
    setRefus(REFUS_FERME)
    aller('refuse')
  }

  const indexEtape = Math.max(0, ETAPES.findIndex((x) => x.id === etape))
  const peutRefuser = etape === 'presentation' || etape === 'lecture' || etape === 'code' || etape === 'champs' || etape === 'consentement'
  const qualite = infos.signataire.qualite

  /** Encadrés du signataire posés sur une page (taille venue du serveur, conservée telle quelle). */
  const encadresDePage = (page: number, interactif: boolean) => (
    <>
      {champs
        .filter((c) => c.page === page)
        .map((c) => (
          <Encadre
            key={c.id}
            champ={c}
            valeur={valeurDe(c)}
            rempli={estRempli(c, valeurs)}
            couleur={couleur}
            surbrillance={surbrillance === c.id}
            inactif={!interactif || c.type === 'date'}
            onClick={() => ouvrirChamp(c)}
            className="absolute"
            style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%` }}
          />
        ))}
    </>
  )
  const ancre = etape === 'lecture' || etape === 'champs'
  const nombreDuType = (type: string) => champs.filter((c) => c.type === type).length

  return (
    <div ref={haut} className="mx-auto flex w-full max-w-2xl flex-col gap-4 scroll-mt-20">
      <StylesEncadres />
      {ancre && champs.length ? <EnteteRestants compteurs={compteurs} couleur={couleur} onAller={allerAuManquant} /> : null}
      {etape !== 'confirmation' && etape !== 'refuse' ? (
        <nav aria-label="Progression" className="flex flex-col gap-2">
          <span className={`${pastilleCyan} max-w-full self-start !whitespace-normal`}>
            Étape {indexEtape + 1} sur {ETAPES.length} · {ETAPES[indexEtape]?.label}
          </span>
          <ol className="flex gap-1.5" aria-hidden="true">
            {ETAPES.map((s, i) => (
              <li key={s.id} className={`h-1.5 flex-1 rounded-full ${i <= indexEtape ? 'bg-[#4F46E5]' : 'bg-[rgba(31,41,55,0.1)]'}`} />
            ))}
          </ol>
        </nav>
      ) : null}

      {erreur ? (
        <p role="alert" className="rounded-xl bg-[rgba(220,38,38,0.08)] px-4 py-3 text-sm font-medium text-[#C42A15]">
          {erreur}
        </p>
      ) : null}

      {etape === 'presentation' ? (
        <>
          <section className={`${bandeau} flex flex-col gap-2 px-6 py-6`}>
            {/* ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign, nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple → ExempleSign */}
            <span className={surtitre}>{`Signature électronique simple · ${MARQUE.nomSign}`}</span>
            <h1 className="m-0 font-heading text-2xl font-bold leading-tight">{infos.document.titre}</h1>
            <p className="m-0 text-[13px] text-[rgba(255,255,255,0.7)]">
              {infos.document.ref ? `${infos.document.ref} · ` : ''}
              {infos.document.pages ? `${infos.document.pages} page${infos.document.pages > 1 ? 's' : ''} · ` : ''}
              {champs.length} champ{champs.length > 1 ? 's' : ''} à remplir
            </p>
          </section>
          <section className={`${carte} flex flex-col gap-4 p-5`}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Fait label="Signataire" valeur={`${infos.signataire.nom} · ${infos.signataire.email}`} sous={qualite} />
              <Fait label="Envoyé par" valeur={[infos.expediteur.nom, infos.expediteur.email, infos.expediteur.tel].filter(Boolean).join(' · ') || MARQUE.nom} />
            </div>
            {infos.autresRestants > 0 ? (
              <p className={`m-0 flex items-start gap-2 text-[13px] ${texteDoux}`}>
                <Users aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
                {infos.autresRestants === 1 ? 'Une autre signature est attendue sur ce document.' : `${infos.autresRestants} autres signatures sont attendues sur ce document.`} Vous ne remplissez que vos propres champs.
              </p>
            ) : null}
            {infos.message ? (
              <div className="rounded-xl bg-[rgba(243,244,246,0.8)] px-4 py-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[rgba(31,41,55,0.5)]">Message de l’expéditeur</div>
                <p className="m-0 mt-1 whitespace-pre-line text-sm text-[#1F2937]">{infos.message}</p>
              </div>
            ) : null}
            <p className={`m-0 flex items-start gap-2 text-[13px] ${texteDoux}`}>
              <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
              Vous allez lire le document en entier, recevoir un code par e-mail, remplir vos champs, dessiner votre signature puis signer. Chaque étape est
              horodatée dans un dossier de preuve.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={boutonPrincipal} onClick={() => aller('lecture')}>
                <FileText aria-hidden="true" className="h-4 w-4" /> Lire le document
              </button>
            </div>
          </section>
        </>
      ) : null}

      {etape === 'lecture' ? (
        <>
          <section className={`${carte} flex flex-col gap-1 p-4`}>
            <h1 className={`m-0 ${titre}`}>Lisez le document jusqu’à la dernière page</h1>
            <p className={`m-0 text-[13px] ${texteDoux}`}>Le bouton « Continuer » s’active une fois toutes les pages affichées.</p>
          </section>
          <LecteurPdf url={urlDocument(jeton)} superposition={(p) => encadresDePage(p, false)} onPages={(n) => setPagesVues((p) => ({ ...p, total: n }))} onPagesVues={(vues, total) => setPagesVues({ vues, total })} />
          <PiedFixe>
            <div className="flex min-w-0 items-center gap-2">
              <span className="hidden text-[13px] font-semibold text-[#1F2937] sm:inline">Lisez tout le document</span>
              <span className={lectureComplete ? pastilleVerte : pastilleCyan} data-lecture={lectureComplete ? 'complete' : 'en-cours'}>
                {lectureComplete ? <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" /> : null}
                {pagesVues.total ? `${Math.min(pagesVues.vues, pagesVues.total)} / ${pagesVues.total} page${pagesVues.total > 1 ? 's' : ''} vue${pagesVues.vues > 1 ? 's' : ''}` : 'Chargement…'}
              </span>
            </div>
            <button type="button" className={boutonPrincipal} disabled={!lectureComplete || occupe} onClick={terminerLecture}>
              {occupe ? <Spinner size="sm" label={null} /> : null} Continuer
            </button>
          </PiedFixe>
        </>
      ) : null}

      {etape === 'code' ? (
        <section className={`${carte} flex flex-col gap-4 p-5`}>
          <div>
            <h1 className={`m-0 ${titre}`}>Vérification de votre identité</h1>
            <p className={`m-0 mt-1 text-[13px] ${texteDoux}`}>Un code à 6 chiffres vous est envoyé à l’adresse {infos.signataire.email}.</p>
          </div>
          {!codeEnvoye ? (
            <button type="button" className={boutonCyan} onClick={demanderCode} disabled={occupe || bloqueSec > 0}>
              {occupe ? <Spinner size="sm" label={null} /> : <Mail aria-hidden="true" className="h-4 w-4" />} Recevoir mon code par e-mail
            </button>
          ) : (
            <form onSubmit={verifierCode} className="flex flex-col gap-3">
              <p className={`${pastilleVerte} self-start`}>
                <Mail aria-hidden="true" className="h-3.5 w-3.5" /> Code envoyé à {codeEnvoye.destinataire} · valable {codeEnvoye.validiteMin} min
              </p>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-[#1F2937]">
                Code reçu par e-mail
                <input
                  className={`${champ} text-center font-heading text-2xl tracking-[0.4em]`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={bloqueSec > 0}
                  aria-describedby="aide-code"
                />
              </label>
              <p id="aide-code" className={`m-0 text-xs ${texteDoux}`}>
                {bloqueSec > 0 ? `Saisie bloquée encore ${bloqueSec} s.` : `${CODE_ESSAIS_MAX} essais au maximum. Le code expire au bout de ${codeEnvoye.validiteMin} minutes.`}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button type="submit" className={boutonPrincipal} disabled={occupe || code.length !== 6 || bloqueSec > 0}>
                  {occupe ? <Spinner size="sm" label={null} /> : null} Vérifier le code
                </button>
                <button type="button" className={boutonContour} onClick={demanderCode} disabled={occupe || bloqueSec > 0}>
                  Recevoir un nouveau code
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {etape === 'champs' ? (
        <>
          <section className={`${carte} flex flex-col gap-3 p-4`}>
            <div>
              <h1 className={`m-0 ${titre}`}>Remplissez les champs demandés</h1>
              <p className={`m-0 mt-1 text-[13px] ${texteDoux}`}>
                {tactile === false
                  ? 'Scannez le QR code avec votre téléphone pour signer de manière manuscrite, ou cliquez sur chaque encadré du document. La date est ajoutée automatiquement.'
                  : 'Touchez chaque encadré du document pour le compléter. Vos initiales ne se dessinent qu’une fois ; la date est ajoutée automatiquement.'}
              </p>
            </div>
            {manquants.length ? null : (
              <p className={`${pastilleVerte} m-0 self-start`}>
                <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" /> Tous les champs sont remplis
              </p>
            )}
          </section>
          {tactile === false ? <PanneauQr jeton={jeton} onDepots={recevoirDepots} onSessionExpiree={sessionExpiree} onPremierEncadre={manquants[0] ? () => montrerChamp(manquants[0]!.id) : undefined} /> : null}
          <LecteurPdf url={urlDocument(jeton)} superposition={(p) => encadresDePage(p, true)} />
          <PiedFixe>
            <span className={manquants.length ? pastilleCyan : pastilleVerte} data-progression-champs>
              {remplis} / {champs.length} encadré{champs.length > 1 ? 's' : ''}
            </span>
            <button type="button" className={boutonPrincipal} disabled={manquants.length > 0} onClick={() => aller('consentement')}>
              Continuer
            </button>
          </PiedFixe>
        </>
      ) : null}

      {etape === 'consentement' ? (
        <section className={`${carte} flex flex-col gap-4 p-5`}>
          <div>
            <h1 className={`m-0 ${titre}`}>Dernière étape : signer</h1>
            <p className={`m-0 mt-1 text-[13px] ${texteDoux}`}>Relisez le récapitulatif puis confirmez votre consentement.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Fait label="Document" valeur={`${infos.document.titre}${infos.document.ref ? ` · ${infos.document.ref}` : ''}`} />
            <Fait label="Signataire" valeur={`${infos.signataire.nom} · ${infos.signataire.email}`} sous={qualite} />
            <Fait label="Champs remplis" valeur={champs.map((c) => LIBELLES_CHAMPS[c.type]).join(', ')} />
            <Fait label="Date de signature" valeur={dateSignature()} />
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[rgba(79,70,229,0.15)] bg-[rgba(243,244,246,0.8)] p-4 text-sm text-[#1F2937]">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#DC2626]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              Je reconnais que cette signature électronique a la même valeur qu’une signature manuscrite, que j’ai lu l’intégralité du document et que
              je consens à être lié(e) par son contenu{qualite ? `, ${qualite.charAt(0).toLowerCase()}${qualite.slice(1)}` : ''}.
            </span>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className={boutonPrincipal} onClick={signer} disabled={!consent || occupe}>
              {occupe ? <Spinner size="sm" label={null} /> : <PenLine aria-hidden="true" className="h-4 w-4" />} Signer
            </button>
            <button type="button" className={boutonContour} onClick={() => aller('champs')} disabled={occupe}>
              Revenir aux champs
            </button>
          </div>
        </section>
      ) : null}
      {etape === 'consentement' ? (
        <section className="flex flex-col gap-2" aria-label="Relecture du document rempli" data-relecture>
          <p className={`m-0 px-1 text-[13px] ${texteDoux}`}>Relisez le document tel qu’il sera signé, avec tous vos encadrés remplis.</p>
          <LecteurPdf url={urlDocument(jeton)} superposition={(p) => encadresDePage(p, false)} />
        </section>
      ) : null}

      {etape === 'confirmation' && resultat && !resultat.finalise ? (
        <section className={`${carte} flex flex-col items-start gap-4 p-6`}>
          <span aria-hidden="true" className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(79,70,229,0.1)] text-[#007A8F]">
            <Users className="h-7 w-7" />
          </span>
          <div>
            <h1 className={`m-0 ${titre}`}>Votre signature est enregistrée</h1>
            <p className={`m-0 mt-1 text-sm ${texteDoux}`}>
              Le document sera finalisé quand tous les signataires auront signé. {resultat.restants === 1 ? 'Une signature est encore attendue.' : `${resultat.restants} signatures sont encore attendues.`} Vous recevrez alors le document signé par e-mail.
            </p>
          </div>
        </section>
      ) : null}

      {etape === 'confirmation' && (!resultat || resultat.finalise) ? (
        <section className={`${carte} flex flex-col items-start gap-4 p-6`}>
          <span aria-hidden="true" className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(22,163,74,0.1)] text-[#15803D]">
            <BadgeCheck className="h-7 w-7" />
          </span>
          <div>
            <h1 className={`m-0 ${titre}`}>Document signé, merci !</h1>
            {/* ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign */}
            <p className={`m-0 mt-1 text-sm ${texteDoux}`}>
              « {infos.document.titre} » est signé et scellé par {MARQUE.nomSign}. Un e-mail vous a été envoyé avec le document signé en pièce jointe.
            </p>
          </div>
          <a href={urlSigne(jeton)} download className={boutonPrincipal}>
            <Download aria-hidden="true" className="h-4 w-4" /> Télécharger le document signé
          </a>
          <p className={`m-0 flex items-start gap-2 text-xs ${texteDoux}`}>
            <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#4F46E5]" />
            Vous pouvez vérifier à tout moment l’intégrité de ce document sur la page{' '}
            <a href="/verifier" className="underline">
              Vérifier un document
            </a>
            .
          </p>
        </section>
      ) : null}

      {etape === 'refuse' ? (
        <section className={`${cartePointillee} flex flex-col items-start gap-3 p-6`}>
          <span aria-hidden="true" className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(220,38,38,0.08)] text-[#C42A15]">
            <XCircle className="h-7 w-7" />
          </span>
          <h1 className={`m-0 ${titre}`}>Refus enregistré</h1>
          {/* ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple */}
          <p className={`m-0 text-sm ${texteDoux}`}>
            Vous avez refusé de signer « {infos.document.titre} ». Votre interlocuteur {MARQUE.nom} en est informé avec votre motif. Le processus de signature est arrêté et ce lien n’est plus actif.
          </p>
        </section>
      ) : null}

      {peutRefuser ? (
        <div className="flex justify-center pt-2">
          <button type="button" className={`${boutonContour} text-[rgba(31,41,55,0.6)]`} onClick={() => setRefus({ ...REFUS_FERME, ouvert: true })}>
            Je refuse de signer
          </button>
        </div>
      ) : null}
      {ancre ? <ReservePied /> : null}

      <PadSignature
        open={!!edition && estDessine(edition.type)}
        type={edition?.type === 'paraphe' ? 'paraphe' : 'signature'}
        nombre={edition ? nombreDuType(edition.type) : 1}
        occupe={occupe}
        erreur={erreurEdition}
        onClose={fermerEdition}
        onValider={validerDessin}
      />

      <Modal
        open={!!edition && !estDessine(edition.type)}
        onClose={fermerEdition}
        title={edition ? LIBELLES_CHAMPS[edition.type] : ''}
        description={edition ? consigneSaisie(edition.type) : undefined}
        mobile="sheet"
        size="sm"
        footer={
          <>
            <button type="button" className={boutonContour} onClick={fermerEdition}>
              Annuler
            </button>
            <button type="button" className={boutonPrincipal} onClick={validerTexte}>
              Valider
            </button>
          </>
        }
      >
        {edition && !estDessine(edition.type) ? (
          <SaisieTexte
            type={edition.type}
            valeur={texteEdite}
            erreur={erreurEdition}
            onChange={(v) => {
              setTexteEdite(v)
              if (erreurEdition) setErreurEdition(null)
            }}
            onValider={validerTexte}
          />
        ) : null}
      </Modal>

      <Modal
        open={refus.ouvert}
        onClose={() => setRefus(REFUS_FERME)}
        title="Refuser de signer ce document ?"
        // ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom (src/marque.ts), ex. Exemple
        description={`Indiquez le motif de votre refus. Votre interlocuteur ${MARQUE.nom} en sera informé et le processus de signature sera arrêté pour tous les signataires.`}
        mobile="sheet"
        size="sm"
        footer={
          <>
            <button type="button" className={boutonContour} onClick={() => setRefus(REFUS_FERME)} disabled={occupe}>
              Annuler
            </button>
            <button type="button" className={boutonPrincipal} onClick={confirmerRefus} disabled={occupe || !refus.motif || !refus.confirme}>
              {occupe ? <Spinner size="sm" label={null} /> : <XCircle aria-hidden="true" className="h-4 w-4" />} Confirmer le refus
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
            <legend className="mb-1.5 text-sm font-semibold text-[#1F2937]">Motif du refus</legend>
            {MOTIFS_REFUS.map((m) => (
              <label key={m} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm text-[#1F2937] ${refus.motif === m ? 'border-[#DC2626] bg-[rgba(220,38,38,0.04)]' : 'border-[rgba(79,70,229,0.15)] bg-white'}`}>
                <input type="radio" name="motif-refus" className="h-4 w-4 shrink-0 accent-[#DC2626]" value={m} checked={refus.motif === m} onChange={() => setRefus((r) => ({ ...r, motif: m }))} />
                {m}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-[#1F2937]">
            Commentaire {refus.motif === 'Autre motif' ? '(obligatoire)' : '(facultatif)'}
            <textarea className={`${champ} min-h-24`} value={refus.commentaire} onChange={(e) => setRefus((r) => ({ ...r, commentaire: e.target.value }))} maxLength={COMMENTAIRE_REFUS_MAX} placeholder="Précisez ce qui doit être corrigé…" />
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[rgba(79,70,229,0.15)] bg-[rgba(243,244,246,0.8)] p-3 text-sm text-[#1F2937]">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#DC2626]" checked={refus.confirme} onChange={(e) => setRefus((r) => ({ ...r, confirme: e.target.checked }))} />
            <span>Je confirme mon refus : ce lien deviendra inactif et le processus de signature sera arrêté.</span>
          </label>
        </div>
      </Modal>
    </div>
  )
}

function Fait({ label, valeur, sous }: { label: string; valeur: string; sous?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-[rgba(243,244,246,0.8)] px-3 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[rgba(31,41,55,0.5)]">{label}</div>
      <div className="text-[13px] font-semibold [overflow-wrap:anywhere]">{valeur}</div>
      {sous ? <div className={`text-xs ${texteDoux} [overflow-wrap:anywhere]`}>{sous}</div> : null}
    </div>
  )
}
