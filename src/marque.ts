/**
 * ✏️ À REMPLACER — identité de VOTRE outil de signature. C'est le seul endroit à modifier pour les textes :
 * tout le module (pages du signataire, e-mails, certificats imprimés, PDF signés, autorité de certification) lit ces valeurs.
 * Liste complète des remplacements (logos, couleurs…) : A-REMPLACER.md.
 *
 * Exemple : une entreprise « Hermes » dont le site est hermes.example :
 *   nom: 'Hermes', nomSign: 'HermesSign', domaine: 'hermes.example'
 */
export const MARQUE = {
  /** ✏️ Nom de votre entreprise ou de votre CRM (ex. « Hermes »). */
  nom: 'XXXX',
  /** ✏️ Nom de l'outil de signature = nom du site + « Sign » (ex. Hermes → « HermesSign »). */
  nomSign: 'XXXXSign',
  /** ✏️ Domaine de votre site, sans https:// (ex. « hermes.example »). */
  domaine: 'XXXX.fr',
} as const
