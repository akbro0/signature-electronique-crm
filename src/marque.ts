/**
 * ✏️ À REMPLACER — identité de VOTRE outil de signature. C'est le seul endroit à modifier pour les textes :
 * tout le module (pages du signataire, e-mails, certificats imprimés, PDF signés, autorité de certification) lit ces valeurs.
 * Liste complète des remplacements (logos, couleurs…) : A-REMPLACER.md.
 *
 * Exemple : une entreprise « Exemple » dont le site est exemple.fr :
 *   nom: 'Exemple', nomSign: 'ExempleSign', domaine: 'exemple.fr'
 */
export const MARQUE = {
  /** ✏️ Nom de votre entreprise ou de votre CRM (ex. « Exemple »). */
  nom: 'XXXX',
  /** ✏️ Nom de l'outil de signature = nom du site + « Sign » (ex. Exemple → « ExempleSign »). */
  nomSign: 'XXXXSign',
  /** ✏️ Domaine de votre site, sans https:// (ex. « exemple.fr »). */
  domaine: 'XXXX.fr',
} as const
