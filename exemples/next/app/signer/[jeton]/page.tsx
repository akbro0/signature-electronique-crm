import type { Metadata } from 'next'
import { and, eq, isNull } from 'drizzle-orm'
import { BadgeCheck, Download, Link2Off, Users, XCircle } from 'lucide-react'
import { MARQUE } from '@/marque'
import { db } from '@/branchements/base'
import { elements } from '@/schema'
import { JETON_FORMAT, masquerEmail, qualiteSignataire } from '@/signature/regles/signature'
import { versSignataire } from '@/signature/serveur'
import { lireLienSignataire, MESSAGE_DEJA_SIGNE, MESSAGE_PAS_SON_TOUR, messageInactif, nomDuSignataire } from '@/signature/serveur/http'
import { ParcoursSignature } from '@/signature/client/ParcoursSignature'
import { boutonPrincipal, carte, cartePointillee, texteDoux, titre } from '@/signature/client/styles'
import { urlSigne, type InfosSignature } from '@/signature/client/api'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const metadata: Metadata = { title: `Signer un document · ${MARQUE.nomSign}` }
export const dynamic = 'force-dynamic'

/** Coordonnées de l'expéditeur lues dans les réglages du CRM (réglage « entreprise »), jamais écrites en dur ; repli : MARQUE.nom. */
async function expediteur(): Promise<InfosSignature['expediteur']> {
  try {
    const [l] = await db()
      .select({ data: elements.data })
      .from(elements)
      .where(and(eq(elements.collection, 'settings'), eq(elements.id, 'entreprise'), isNull(elements.supprimeLe)))
      .limit(1)
    const e = (l?.data && typeof l.data === 'object' ? l.data : {}) as Record<string, unknown>
    const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    return { nom: s(e.nom) || MARQUE.nom, email: s(e.email), tel: s(e.tel) }
  } catch {
    return { nom: MARQUE.nom, email: '', tel: '' }
  }
}

/** Nom de l'entreprise affiché au signataire (« votre interlocuteur … ») : réglages du CRM, repli MARQUE.nom. */
// ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
const nomEntreprise = async () => (await expediteur()).nom

function Explication({ titreTexte = 'Lien de signature indisponible', texte, icone = 'lien', enfants }: { titreTexte?: string; texte: string; icone?: 'lien' | 'arret' | 'attente'; enfants?: React.ReactNode }) {
  const Icone = icone === 'arret' ? XCircle : icone === 'attente' ? Users : Link2Off
  return (
    <div className="flex flex-1 items-center justify-center">
      <section className={`${cartePointillee} flex w-full max-w-xl flex-col items-start gap-3 p-8`}>
        <Icone aria-hidden="true" className={`h-6 w-6 ${icone === 'arret' ? 'text-[#C42A15]' : 'text-[#4F46E5]'}`} />
        <h1 className={`m-0 ${titre}`}>{titreTexte}</h1>
        <p className={`m-0 max-w-[560px] text-sm ${texteDoux}`}>{texte}</p>
        {enfants}
      </section>
    </div>
  )
}

const dateLongue = (d: Date | null) => (d ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }) : '—')

/**
 * Page publique de signature : <espace de votre domaine>/signer/<jeton> (le jeton est le seul secret, reçu par e-mail).
 * Le lien est PERSONNEL à un signataire ; la page lit { enveloppe, signataire } et ne montre que ses champs.
 */
export default async function PageSigner({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params
  const lien = JETON_FORMAT.test(jeton) ? await lireLienSignataire(jeton) : null
  if (!lien) return <Explication texte={`Ce lien est invalide ou a déjà été utilisé. S’il a été remplacé, un nouveau lien vient de vous être envoyé par e-mail : ouvrez le plus récent. Sinon, demandez un nouvel envoi à votre interlocuteur ${await nomEntreprise()}.`} />
  const { e, s, lecture } = lien

  if (!lecture.ok && (lecture.raison === 'terminee' || lecture.raison === 'expiree')) {
    if (e.statut === 'signee' && e.fichierSigneSha) {
      return (
        <div className="flex flex-1 items-center justify-center">
          <section className={`${carte} flex w-full max-w-xl flex-col items-start gap-4 p-6`}>
            <span aria-hidden="true" className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(22,163,74,0.1)] text-[#15803D]">
              <BadgeCheck className="h-7 w-7" />
            </span>
            <h1 className={`m-0 ${titre}`}>Ce document est déjà signé</h1>
            <p className={`m-0 text-sm ${texteDoux}`}>« {e.titre} » a été signé le {dateLongue(e.signeLe)}. Vous pouvez le télécharger à nouveau.</p>
            <a href={urlSigne(jeton)} download className={boutonPrincipal}>
              <Download aria-hidden="true" className="h-4 w-4" /> Télécharger le document signé
            </a>
          </section>
        </div>
      )
    }
    if (e.statut === 'refusee' || e.statut === 'annulee') {
      // Celui qui a refusé revoit son refus ; les AUTRES signataires voient le processus arrêté.
      if (e.statut === 'refusee' && s.statut === 'refuse') return <Explication titreTexte="Refus enregistré" icone="arret" texte={`Vous avez refusé de signer ce document. Votre interlocuteur ${await nomEntreprise()} en est informé. Ce lien n’est plus actif.`} />
      return <Explication titreTexte="Signature arrêtée" icone="arret" texte={`${messageInactif(e, s)} Ce lien n’est plus actif ; votre interlocuteur ${await nomEntreprise()} vous recontactera si une nouvelle version est préparée.`} />
    }
    return <Explication texte={messageInactif(e, s)} />
  }

  // Signataire qui a déjà signé alors que d'autres signatures sont attendues ; signataire dont ce n'est pas encore le tour.
  if (!lecture.ok && lecture.raison === 'deja_signe') return <Explication titreTexte="Votre signature est enregistrée" icone="attente" texte={`${MESSAGE_DEJA_SIGNE} Vous recevrez alors le document signé par e-mail.`} />
  if (!lecture.ok && lecture.raison === 'pas_son_tour') return <Explication titreTexte="Ce n’est pas encore votre tour" icone="attente" texte={MESSAGE_PAS_SON_TOUR} />
  if (!lecture.ok) return <Explication titreTexte="Refus enregistré" icone="arret" texte="Vous avez refusé de signer ce document. Ce lien n’est plus actif." />

  const forme = versSignataire(s)
  const infos: InfosSignature = {
    document: { titre: e.titre, ref: e.ref, pages: e.pages, champs: lien.champs },
    signataire: { id: s.id, nom: nomDuSignataire(s), email: masquerEmail(s.email), type: forme.type, qualite: qualiteSignataire(forme), rang: Math.max(0, lien.signataires.findIndex((x) => x.id === s.id)) },
    autresRestants: lien.autresRestants,
    message: e.message,
    statut: e.statut,
    lectureComplete: !!s.lectureCompleteLe,
    expireLe: e.expireLe.toISOString(),
    expediteur: await expediteur(),
  }
  return <ParcoursSignature jeton={jeton} infos={infos} />
}
