/**
 * CONTRAT PARTAGÉ (e-mails de signature) — entre :
 *  - le serveur de signature (parcours du signataire, fin de parcours sur téléphone, e-mails de progression), qui MET EN
 *    FILE les e-mails via mettreEnFileEmail (src/branchements/documents-crm.ts) en remplissant `gabarit` ;
 *  - le service d'envoi de votre CRM, qui MET EN FORME ces e-mails : si l'activité porte `mail.gabarit`, le HTML est
 *    produit par `rendreGabaritSignature(gabarit, entreprise, avecLogo)` (src/signature/emails/gabarits-signature.ts) ;
 *    sinon, votre mise en forme générique.
 * Le corps texte (`body`) reste toujours rempli (version texte de l'e-mail et trace lisible dans le CRM).
 * Vocabulaire : en-tête « <nom de l'outil> » (MARQUE.nomSign, src/marque.ts), « Signature électronique simple » ;
 * jamais « qualifiée » ; jamais « au doigt » (dire « signature manuscrite », « signer de manière manuscrite sur votre téléphone »).
 */

/** Modèles d'e-mails de signature (valeurs de EmailAuto.modele). */
export type ModeleEmailSignature =
  | 'a_signer' // invitation à signer (lien)
  | 'relance' // rappel (nouveau lien)
  | 'code' // code à usage unique
  | 'progression_signe' // au signataire qui vient de signer, alors que d'autres doivent encore signer
  | 'progression_attente' // aux signataires qui n'ont pas encore signé, quand un autre vient de signer
  | 'signature' // document signé (tous ont signé) — PDF signé joint
  | 'refus' // refus d'un signataire (à l'entreprise)
  | 'ancrage' // récapitulatif des ancrages du journal, le 1er et le 15 (à l'entreprise)
  | 'integrite' // vérification d'intégrité (alerte, à l'entreprise)

/** Données de mise en forme d'un e-mail de signature (stockées dans activities.mail.gabarit, JSON simple). */
export type GabaritSignature = {
  modele: ModeleEmailSignature
  /** Prénom Nom du destinataire (salutation). */
  destinataire?: string
  /** Titre et référence du document concerné. */
  document?: { titre: string; ref?: string; pages?: number }
  /** Bouton principal (lien de signature, de vérification…). Absent pour progression_signe / ancrage. */
  bouton?: { libelle: string; url: string }
  /** Message libre de l'expéditeur (invitation à signer). */
  message?: string
  /** Code à 6 chiffres (modèle « code ») — affiché en gros. */
  code?: string
  /** Validité en clair (« 10 minutes », « jusqu'au 5 décembre 2026 »). */
  validite?: string
  /** Progression : qui a signé, qui reste (prénoms + noms). */
  progression?: { signes: string[]; restants: string[]; vientDeSigner?: string }
  /** Refus : motif et commentaire. */
  refus?: { signataire: string; motif: string; commentaire?: string }
  /** Ancrage / intégrité : lignes de détail. */
  details?: string[]
  /** Identifiant de preuve (document signé). */
  preuveId?: string
}

/** Objets (sujets) des e-mails de progression — l'agent « parcours » les utilise tels quels. */
export const SUJETS_PROGRESSION = {
  progression_signe: (titre: string) => `Signature reçue — ${titre}`,
  progression_attente: (titre: string) => `Votre signature est attendue — ${titre}`,
} as const
