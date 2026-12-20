/**
 * CONTRAT PARTAGÉ — module de signature complet : plusieurs signataires, qualité, dessin obligatoire,
 * QR code en option, refus motivé, certificat personnel par signataire, journal signé, SMS prêt.
 * Complète src/signature/contrat.ts (qui reste valable). Vocabulaire : « Signature électronique simple · <nom de l'outil> ».
 * Le mot « qualifiée » n'apparaît JAMAIS. Aucune pièce d'identité n'est demandée (choix de conception).
 */
import type { ChampSignature as ChampBase, EvenementPreuve as EvenementBase } from '@/signature/contrat'
import { MARQUE as IDENTITE } from '@/marque'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const MARQUE_SIGN = IDENTITE.nomSign
export const NIVEAU = `Signature électronique simple · ${MARQUE_SIGN}` as const
export const MENTION_LEGALE =
  `Signature électronique au sens de l'article 1367 du Code civil et de l'article 3, point 10, du règlement (UE) n° 910/2014 (eIDAS), avec dossier de preuve ${MARQUE_SIGN}. Identification du signataire par adresse e-mail et code à usage unique.` as const

export type TypeSignataire = 'particulier' | 'interlocuteur' | 'dirigeant' | 'representant' | 'autre'

/** Un signataire d'une enveloppe (stocké dans la table `signataires`, et recopié dans doc.sig.signataires[] côté CRM). */
export type Signataire = {
  id: string // UUID v7
  type: TypeSignataire
  prenom: string
  nom: string
  societe?: string
  fonction?: string
  role?: string
  email: string
  telephone?: string
  /** Mention imprimée près de la signature et dans la preuve, ex. « signant au nom de la société ABC en qualité de directeur ». */
  qualite?: string
  ordre?: number // facultatif : signature séquentielle si renseigné
  obligatoire: boolean
  statut: 'en_attente' | 'ouvert' | 'signe' | 'refuse'
}

/** Champ étendu : attribué à un signataire, obligatoire ou non, nouveau type « qualite ». */
export type ChampSignature = Omit<ChampBase, 'type'> & {
  type: ChampBase['type'] | 'qualite'
  signataireId: string
  obligatoire: boolean
}

export type StatutEnveloppeComplet =
  | 'envoyee'
  | 'partiellement_signee'
  | 'signee' // toutes les signatures obligatoires faites → scellement → finalisée
  | 'refusee'
  | 'expiree'
  | 'annulee'

export const MOTIFS_REFUS = [
  'Document incorrect',
  'Informations incorrectes',
  'Conditions non acceptées',
  'Montant incorrect',
  'Demande de modification',
  'Mauvais signataire',
  'Autre motif',
] as const
export type MotifRefus = (typeof MOTIFS_REFUS)[number]

export type Refus = { signataireId: string; motif: MotifRefus; commentaire?: string; le: string }

/** Jeton court de dessin (QR code) : lié à l'enveloppe ET au signataire, 10 min, usage unique. */
export const QR_VALIDITE_MIN = 10
/** Identifiant du signataire implicite d'une enveloppe sans ligne `signataires` (enveloppe à signataire unique) dans les jetons de dessin et le journal. */
export const SIGNATAIRE_IMPLICITE = 'principal'
export type Origine = 'ordinateur' | 'telephone'

/** Types d'événements ajoutés au journal (en plus de ceux de contrat.ts). */
export type TypeEvenementComplet =
  | EvenementBase['type']
  | 'qr_cree'
  | 'qr_utilise'
  | 'dessin_valide'
  | 'certificat_signataire' // certificat personnel délivré au signataire
  | 'signature_signataire' // PDF signé avec la clé du signataire
  | 'finalisation' // toutes les signatures obligatoires faites
  | 'nouvelle_version'
  | 'ancrage' // empreinte de tête du journal ancrée (fichier scellé + e-mail quotidien)
  | 'verification_integrite'

/** Entrée du journal, signée par la clé « journal » de l'outil (distincte de la clé de scellement). */
export type EvenementPreuveComplet = Omit<EvenementBase, 'type'> & {
  type: TypeEvenementComplet
  signataireId?: string
  origine?: Origine
  signatureJournal: string // signature (base64) de `empreinte` par la clé journal
  cleJournalId: string // 'JOURNAL-AAAA-NN'
}

/** Sections ajoutées au dossier de preuve (le format d'affichage du CRM est conservé dans DossierPreuve de contrat.ts). */
export type DossierPreuveComplet = {
  niveau: typeof NIVEAU
  mentionLegale: typeof MENTION_LEGALE
  document: {
    identifiant: string
    version: number
    versionPrecedente?: string
    hashInitial: string
    hashFinal: string
    creeLe: string
    envoyeLe: string
    signeLe?: string
    finaliseLe?: string
    scelleLe?: string
  }
  signataires: (Signataire & {
    verifications: { email: boolean; code: boolean; sms: boolean; qr: boolean }
    certificatPersonnel?: { sujet: string; empreinte: string; delivreLe: string; valideJusquAu: string }
  })[]
  signatures: {
    signataireId: string
    le: string
    image: string // URL /api/files/<sha> de l'image dessinée
    champs: string[]
    origine: Origine
    hashSignature: string
  }[]
  refus?: Refus[]
  technique: {
    ordinateur?: { ip: string; userAgent: string; appareil: string; navigateur: string; os: string }
    telephone?: { ip: string; userAgent: string; appareil: string; navigateur: string; os: string }
    sessions: string[]
    qr?: { creeLe: string; utiliseLe?: string }
  }
  scellement: { keyId: string; algorithme: string; horodatage: `serveur ${typeof MARQUE_SIGN} (horloge NTP)`; hashSigned: string; seal: string }
  journal: EvenementPreuveComplet[]
  ancrage?: { tete: string; le: string }
}

/** SMS : prêt à brancher, aucun prestataire inventé. */
export interface FournisseurSms {
  readonly nom: 'aucun' | string
  envoyer(entree: { vers: string; texte: string }): Promise<{ id: string }>
  verifierNumero(numero: string): { ok: boolean; e164?: string; raison?: string }
}
export const SMS_CODE_VALIDITE_MIN = 10
export const SMS_ESSAIS_MAX = 5

/** Routes ajoutées (hôte espace). */
export const ROUTES_SIGNATURE_COMPLET = {
  dessinQr: '/signer/[jeton]/dessin/[code]', // page téléphone ouverte par le QR code
  api: {
    qr: 'POST /api/signature/[jeton]/qr', // crée un jeton court + image QR (PNG data URL)
    dessin: 'POST /api/signature/[jeton]/dessin/[code]', // dépôt du dessin depuis le téléphone
    etatDessin: 'GET /api/signature/[jeton]/dessin', // l'ordinateur attend le dessin (SSE ou sondage)
    refuser: 'POST /api/signature/[jeton]/refuser', // { motif, commentaire? }
  },
} as const
