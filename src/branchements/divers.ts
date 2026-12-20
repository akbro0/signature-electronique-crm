/**
 * 🔌 À BRANCHER — petites règles propres au CRM d'origine, utilisées par le module. Adaptez-les à vos données.
 */
type Objet = Record<string, unknown>
const objet = (v: unknown): Objet => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Objet) : {})

/** Taille maximale d'un PDF reçu (vérification d'un PDF signé). */
export const TAILLE_MAX_FICHIER = 50 * 1024 * 1024

/**
 * Empreinte SHA-256 d'un fichier d'après son adresse dans le CRM (« /api/files/<sha256>?… »), sinon null.
 * 🔌 Le document à signer porte l'adresse de son PDF (champ `url` du document) : adaptez au format de vos adresses.
 */
export function shaDepuisUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const m = /^\/api\/files\/([a-f0-9]{64})(?:[?#].*)?$/.exec(url.trim())
  return m ? m[1]! : null
}

const nettoyerNumero = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, 60) : '')

/**
 * Numéro affiché d'un document (devis, facture…) : son champ `ref`, '' s'il n'en a pas encore.
 * 🔌 Adaptez au champ « numéro » de vos documents.
 */
export function numeroDe(d: Objet | null | undefined): string {
  const ref = nettoyerNumero(d?.ref)
  return !d || d.refProvisoire === true || ref === 'N° en attente' || ref === 'N° à compléter' ? '' : ref
}

/**
 * Envoi en signature programmé : `sig.programmeLe` (date ISO) du document, en ms, sinon null.
 * Le worker d'exemple ne crée la demande de signature qu'à cette heure-là.
 */
export function signatureProgrammee(doc: unknown): number | null {
  const v = objet(objet(doc).sig).programmeLe
  if (typeof v !== 'string' || !v) return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}
