import type { DossierPreuveComplet, MARQUE_SIGN } from '@/signature/contrat-complet'
/**
 * CONTRAT PARTAGÉ — signature électronique simple intégrée (SES, eIDAS).
 *
 * Côté CRM, l'interface garde son flux : sendSign → éditeur de champs → doSendSign pose sur le document
 *   d.status = 'envoyé', d.sig = { sentAt, viewedAt, signedAt, email, message, fields[] }.
 * Le SERVEUR (worker) voit arriver un document avec sig.sentAt et sans sig.enveloppeId : il crée une enveloppe,
 * met en file l'e-mail « document à signer » (envoyé par votre service d'e-mail), et réécrit le document (horloge serveur) avec
 *   sig.enveloppeId, sig.lien (jamais le jeton : seul le signataire le reçoit par e-mail).
 * Le signataire ouvre espace.<votre-domaine>/signer/<jeton> → lecture complète → code à 6 chiffres par e-mail
 *   → remplit les champs → consentement → signature. Le serveur scelle le PDF (PAdES, certificat de l'outil),
 *   construit le journal chaîné et le dossier de preuve, puis réécrit le document :
 *   d.status = 'signé', d.signedVia = 'électronique', d.signedAt, d.sig.signedAt, d.sig.viewedAt,
 *   d.urlSigne = '/api/files/<sha>?v=orig', d.proof = DossierPreuve (format attendu par le CRM, voir ci-dessous).
 *   À votre CRM d'en tirer les conséquences (ex. un devis signé devient une commande), comme pour une signature
 *   sur papier, mais avec signedVia = 'électronique' (la preuve n'est jamais fabriquée par le navigateur, seulement par le serveur).
 */

/** Types de champs du CRM (sig.fields[].type). Coordonnées en % de la page. */
export type ChampSignature = {
  id: string
  type: 'signature' | 'paraphe' | 'date' | 'nom' | 'mention' | 'texte' | 'case'
  page: number // 1-based
  x: number
  y: number
  w: number
  h: number
  valeur?: string // rempli à la signature (texte, nom, mention, 'oui' pour une case, image data URL pour signature/paraphe)
}

export type StatutEnveloppe = 'envoyee' | 'ouverte' | 'code_envoye' | 'signee' | 'refusee' | 'expiree' | 'annulee'

/** Entrée du journal chaîné : chaque entrée contient l'empreinte de la précédente. */
export type EvenementPreuve = {
  n: number
  type:
    | 'envoi'
    | 'ouverture'
    | 'lecture_complete'
    | 'code_envoye'
    | 'code_valide'
    | 'code_refuse'
    | 'champs_remplis'
    | 'consentement'
    | 'signature'
    | 'scellement'
    | 'copie_envoyee'
    | 'refus'
    | 'annulation'
  le: string // ISO 8601, horloge serveur (NTP)
  ip?: string
  appareil?: string
  os?: string
  navigateur?: string
  details?: Record<string, unknown> // jamais de secret, jamais le code en clair
  precedent: string // sha256 de l'entrée précédente (ou '0'.repeat(64) pour la première)
  empreinte: string // sha256(canonique(entrée sans `empreinte`))
}

/**
 * Dossier de preuve, dans le FORMAT AFFICHÉ PAR LE CRM (à afficher par votre CRM :
 * id, engine, alg, keyId, hashOrig, hashSigned, seal, ip, device, os, browser, signer, email, tel, otpCh, otpTo,
 * fields, events[]). `events` est la liste d'affichage [date, heure, titre, sous-titre, icône] dérivée du journal.
 * Le journal complet (`journal`) et les fichiers (`fichiers`) sont des ajouts.
 */
export type DossierPreuve = {
  id: string // 'PRV-AAAA-XXXXXX'
  engine: `${typeof MARQUE_SIGN} (moteur interne)`
  alg: 'RSA-PSS-3072 · SHA-256' | 'ECDSA-P256 · SHA-256'
  keyId: string // 'SIGN-AAAA-NN'
  hashOrig: string
  hashSigned: string
  seal: string // signature (base64) de hashSigned par la clé de scellement de l'outil
  ip: string
  device: string
  os: string
  browser: string
  signer: string
  email: string
  tel: string
  otpCh: 'Email'
  otpTo: string // e-mail masqué
  fields: string // résumé des champs, comme l'affiche le CRM
  events: [string, string, string, string, string][]
  journal: EvenementPreuve[]
  /** URLs /api/files/<sha>?v=orig ; `zip` : le dossier de preuve complet ; `dossier` : son PDF « Dossier de preuve ». */
  fichiers: { signe: string; certificat: string; zip: string; dossier?: string }
  /** Dossier de preuve complet (signataires, certificats personnels, journal signé, versions, ancrage). */
  complet?: DossierPreuveComplet
}

/** Interface prestataire : `interne` est la seule implémentation ; `prestataire` est un emplacement DÉSACTIVÉ. */
export interface FournisseurSignature {
  readonly nom: 'interne' | 'prestataire'
  creerEnveloppe(entree: { documentId: string; signataire: { nom: string; email: string }; champs: ChampSignature[]; message: string }): Promise<{ enveloppeId: string }>
  annuler(enveloppeId: string): Promise<void>
  statut(enveloppeId: string): Promise<StatutEnveloppe>
}

export const LIEN_VALIDITE_JOURS = 30
export const CODE_VALIDITE_MIN = 10
export const CODE_ESSAIS_MAX = 5
export const PREUVE_CONSERVATION_ANS = 10

/** Routes publiques (hôte espace.) */
export const ROUTES_SIGNATURE = {
  page: '/signer/[jeton]',
  api: {
    ouvrir: 'POST /api/signature/[jeton]/ouvrir', // → infos document (titre, pages, champs), journal « ouverture »
    lecture: 'POST /api/signature/[jeton]/lecture', // toutes les pages vues
    code: 'POST /api/signature/[jeton]/code', // envoie le code par e-mail
    verifier: 'POST /api/signature/[jeton]/verifier', // { code } → session de signature courte
    signer: 'POST /api/signature/[jeton]/signer', // { champs: ChampSignature[] (avec valeur), consentement: true }
    refuser: 'POST /api/signature/[jeton]/refuser',
    document: 'GET /api/signature/[jeton]/document', // PDF à lire (uniquement pendant la signature)
    signe: 'GET /api/signature/[jeton]/signe', // PDF signé (après signature)
  },
  verifier: '/verifier', // page publique : dépôt d'un PDF → intègre et signé par cet outil ?
} as const
