/**
 * ✏️ À REMPLACER — couleurs et ombres de VOTRE marque pour les écrans du signataire (classes Tailwind `marque-*`).
 * À fusionner dans la configuration Tailwind de votre CRM (Tailwind CSS 3) :
 *
 *   import { marque } from './tailwind.marque'
 *   export default { content: [...], theme: { extend: marque } }
 *
 * Les valeurs ci-dessous sont une palette neutre par défaut (ardoise + indigo) : remplacez-les par vos couleurs.
 * Les e-mails et les certificats imprimés ont leurs couleurs en dur (styles en ligne) : voir A-REMPLACER.md.
 */
export const marque = {
  colors: {
    'marque-night': '#1F2937', // ✏️ couleur sombre principale (textes, bandeaux)
    'marque-blue': '#3730A3', // ✏️ bleu secondaire
    'marque-red': '#DC2626', // ✏️ bouton principal / alerte
    'marque-cyan': '#4F46E5', // ✏️ couleur d'accent
    'marque-cyan-dark': '#4338CA', // ✏️ accent foncé (textes sur fond clair)
    'marque-red-dark': '#B91C1C', // ✏️ alerte foncée
    'marque-green': '#15803D',
    'marque-amber': '#B45309',
    'marque-glacier': '#F3F4F6', // ✏️ fond très clair
    'marque-glass': 'rgba(255,255,255,0.6)',
  },
  fontFamily: {
    heading: ['Inter', 'system-ui', 'sans-serif'], // ✏️ police des titres
    body: ['Inter', 'system-ui', 'sans-serif'], // ✏️ police du texte
  },
  boxShadow: {
    marque: '0 4px 30px rgba(79,70,229,0.15)',
    'marque-lg': '0 8px 40px rgba(79,70,229,0.2)',
    'marque-card': '0 2px 20px rgba(79,70,229,0.1)',
    'marque-pop': '0 12px 48px rgba(31,41,55,0.18)',
  },
} as const
