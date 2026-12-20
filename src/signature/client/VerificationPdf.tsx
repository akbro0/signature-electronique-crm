'use client'

import { useRef, useState } from 'react'
import { BadgeCheck, FileSearch, ShieldAlert } from 'lucide-react'
import { MARQUE } from '@/marque'
import { Spinner } from '@/branchements/ui'
import { boutonPrincipal, carte, pastilleRouge, pastilleVerte, texteDoux, titre } from '@/signature/client/styles'

/** Verdict du serveur (src/signature/serveur/verification.ts) : vérification cryptographique réelle. */
type Resultat = { signeParMarque: boolean; integre: boolean; keyId?: string; preuveId?: string; signeLe?: string; details: string[] }

const TAILLE_MAX = 50 * 1024 * 1024

/** Dépôt d'un PDF → POST /api/signature/verifier-pdf → intègre et signé par la clé de l'outil (MARQUE), ou modifié / non reconnu. */
export function VerificationPdf() {
  const [fichier, setFichier] = useState<File | null>(null)
  const [resultat, setResultat] = useState<Resultat | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [occupe, setOccupe] = useState(false)
  const entree = useRef<HTMLInputElement>(null)

  const choisir = (f: File | null) => {
    setResultat(null)
    setErreur(null)
    if (f && f.size > TAILLE_MAX) {
      setFichier(null)
      return setErreur('Fichier trop volumineux (50 Mo au maximum).')
    }
    setFichier(f)
  }

  const verifier = async () => {
    if (!fichier) return
    setOccupe(true)
    setErreur(null)
    try {
      const r = await fetch('/api/signature/verifier-pdf', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: fichier })
      const data = (await r.json().catch(() => ({}))) as Record<string, unknown>
      if (!r.ok) setErreur(String(data.message ?? 'Vérification impossible pour le moment.'))
      // Champ JSON renvoyé par verifierPdf (src/signature/serveur/verification.ts) : à renommer ici en même temps que côté serveur.
      else setResultat({ signeParMarque: data.signeParMarque === true, integre: data.integre === true, keyId: typeof data.keyId === 'string' ? data.keyId : undefined, preuveId: typeof data.preuveId === 'string' ? data.preuveId : undefined, signeLe: typeof data.signeLe === 'string' ? data.signeLe : undefined, details: Array.isArray(data.details) ? data.details.map(String) : [] })
    } catch {
      setErreur('Connexion impossible. Vérifiez votre réseau puis réessayez.')
    } finally {
      setOccupe(false)
    }
  }

  const valide = !!resultat && resultat.integre && resultat.signeParMarque
  const modifie = !!resultat && !valide && resultat.signeParMarque !== undefined && (resultat.signeParMarque || !!resultat.keyId || !!resultat.preuveId)

  return (
    <section className={`${carte} flex flex-col gap-4 p-5`}>
      <label
        className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-[20px] border-[1.5px] border-dashed border-[rgba(79,70,229,0.25)] bg-[rgba(243,244,246,0.6)] p-6 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          choisir(e.dataTransfer.files[0] ?? null)
        }}
      >
        <FileSearch aria-hidden="true" className="h-6 w-6 text-[#4F46E5]" />
        <span className="text-sm font-semibold text-[#1F2937]">{fichier ? fichier.name : 'Choisir le PDF signé'}</span>
        <span className={`text-xs ${texteDoux}`}>{fichier ? `${(fichier.size / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} Ko` : 'PDF uniquement, 50 Mo au maximum'}</span>
        <input ref={entree} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => choisir(e.target.files?.[0] ?? null)} />
      </label>
      {erreur ? (
        <p role="alert" className="m-0 rounded-xl bg-[rgba(220,38,38,0.08)] px-4 py-3 text-sm font-medium text-[#C42A15]">
          {erreur}
        </p>
      ) : null}
      <button type="button" className={`${boutonPrincipal} self-start`} onClick={verifier} disabled={!fichier || occupe}>
        {occupe ? <Spinner size="sm" label={null} /> : null} Vérifier ce document
      </button>
      {resultat ? (
        <div className={`${carte} flex flex-col gap-2 p-4`} role="status" data-resultat={valide ? 'integre' : modifie ? 'modifie' : 'non-reconnu'}>
          {/* ✏️ À REMPLACER : nom de l'entreprise = MARQUE.nom, nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign */}
          {valide ? (
            <>
              <span className={`${pastilleVerte} self-start`}>
                <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" /> Document intègre, signé par {MARQUE.nom}
              </span>
              <h2 className={`m-0 ${titre}`}>Signature vérifiée</h2>
              <p className={`m-0 text-sm ${texteDoux}`}>
                Signature électronique · {MARQUE.nomSign}{resultat.keyId ? ` · clé ${resultat.keyId}` : ''}
                {resultat.signeLe
                  ? `, le ${new Date(resultat.signeLe).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}`
                  : ''}
                {resultat.preuveId ? ` · preuve ${resultat.preuveId}` : ''}. Le fichier n’a subi aucune modification depuis sa signature.
              </p>
            </>
          ) : (
            <>
              <span className={`${pastilleRouge} self-start`}>
                <ShieldAlert aria-hidden="true" className="h-3.5 w-3.5" /> {modifie ? 'Document modifié depuis sa signature' : 'Document non reconnu'}
              </span>
              <h2 className={`m-0 ${titre}`}>{modifie ? 'Ce document a été modifié' : `Ce fichier n’est pas un document signé par ${MARQUE.nom}`}</h2>
              <p className={`m-0 text-sm ${texteDoux}`}>
                {modifie
                  ? `La signature ${MARQUE.nom} est présente mais le contenu ne correspond plus à ce qui a été scellé. Déposez le PDF signé tel qu’il vous a été envoyé.`
                  : `Il n’a pas été signé par ${MARQUE.nom}, ou il a été modifié depuis sa signature. Déposez le PDF signé tel qu’il vous a été envoyé.`}
              </p>
              {resultat.details.length ? (
                <ul className={`m-0 list-disc pl-5 text-xs ${texteDoux}`}>
                  {resultat.details.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}
