/**
 * Règles pures de la signature électronique, partagées par la page de signature et les routes :
 * contrôle des champs remplis par le signataire, masquage d'une adresse, format du jeton.
 */
import type { ChampSignature, StatutEnveloppe } from '@/signature/contrat'
import { MOTIFS_REFUS, type MotifRefus, type Signataire, type StatutEnveloppeComplet } from '@/signature/contrat-complet'

/** Jeton du lien de signature : 32 octets aléatoires en base64url (43 caractères), tel qu'il figure dans l'adresse /signer/<jeton>. */
export const JETON_FORMAT = /^[A-Za-z0-9_-]{43}$/

/** Statuts pendant lesquels un signataire peut encore agir (« partiellement_signee » : d'autres signatures sont attendues). */
export const STATUTS_ACTIFS: readonly (StatutEnveloppe | StatutEnveloppeComplet)[] = ['envoyee', 'ouverte', 'code_envoye', 'partiellement_signee']

/** Code court du QR code (16 octets aléatoires en base64url, 22 caractères) : /signer/<jeton>/dessin/<code>. */
export const CODE_DESSIN_FORMAT = /^[A-Za-z0-9_-]{22}$/

/** Message affiché aux autres signataires d'une enveloppe refusée ou annulée. */
export const MESSAGE_ARRET = 'Le processus de signature a été arrêté.'

export function enveloppeActive(statut: string, expireLe: Date, maintenant = new Date()): boolean {
  return (STATUTS_ACTIFS as readonly string[]).includes(statut) && expireLe.getTime() > maintenant.getTime()
}

/** Libellé de chaque type de champ (identique à l'éditeur de champs du CRM). */
export const LIBELLES_CHAMPS: Record<ChampSignature['type'] | 'qualite', string> = {
  signature: 'Signature',
  paraphe: 'Paraphe',
  date: 'Date de signature',
  nom: 'Nom complet',
  mention: '« Bon pour accord »',
  texte: 'Texte libre',
  case: 'Case à cocher',
  qualite: 'Qualité du signataire',
}

export const MENTION_ATTENDUE = 'Bon pour accord'
/** Image PNG en data URL (signature ou paraphe DESSINÉ, fond transparent), 200 Ko au plus. */
export const IMAGE_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/
export const IMAGE_MAX = 200_000
/** En-tête PNG (8 octets) tel qu'il apparaît au début du base64. */
const PNG_BASE64_PREFIXE = 'iVBORw0KGg'

/** Dessin obligatoire : image PNG valide (data URL, en-tête PNG réel), ni vide ni au-delà de 200 Ko. Règle pure (sans Buffer). */
export function dessinValide(valeur: string | undefined): boolean {
  const v = (valeur ?? '').trim()
  if (!IMAGE_DATA_URL.test(v) || v.length > IMAGE_MAX) return false
  const base64 = v.slice('data:image/png;base64,'.length)
  return base64.startsWith(PNG_BASE64_PREFIXE) && base64.length > PNG_BASE64_PREFIXE.length + 8
}

/** Comparaison souple de la mention : accents, casse, espaces et ponctuation ignorés. */
export function mentionConforme(valeur: string): boolean {
  const n = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
  return n(valeur) === n(MENTION_ATTENDUE)
}

/** Date de signature affichée dans le champ « date » (JJ/MM/AAAA, Paris). */
export function dateSignature(maintenant = new Date()): string {
  return maintenant.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' })
}

/** Valeur acceptable pour un champ d'un type donné (sans la date, imposée par le serveur). */
export function valeurValide(type: ChampSignature['type'] | 'qualite', valeur: string | undefined): boolean {
  const v = (valeur ?? '').trim()
  switch (type) {
    case 'signature':
    case 'paraphe':
      return dessinValide(v)
    case 'qualite':
      return v.length >= 1 && v.length <= 200
    case 'date':
      return true
    case 'nom':
      return v.length >= 2 && v.length <= 120
    case 'mention':
      return mentionConforme(v)
    case 'texte':
      return v.length >= 1 && v.length <= 500
    case 'case':
      return v === 'oui'
  }
}

/** Champ tel que la page et les routes le manipulent (avec le type « qualite », le signataire et le caractère obligatoire). */
export type ChampControle = Omit<ChampSignature, 'type'> & { type: ChampSignature['type'] | 'qualite'; signataireId?: string; obligatoire?: boolean }
export type ControleChamps = { ok: true; champs: ChampControle[] } | { ok: false; message: string; manquants: string[] }

/**
 * Contrôle, côté serveur, les valeurs envoyées par le signataire pour SES champs : chaque champ est obligatoire sauf si
 * l'éditeur l'a marqué facultatif (`obligatoire: false` ; une signature l'est toujours), une valeur saisie
 * doit être valide, au moins une signature, et la date est celle du serveur. Les champs inconnus envoyés par le client sont ignorés.
 */
export function controlerChamps(attendus: ChampControle[], remplis: { id: string; valeur?: string }[], maintenant = new Date()): ControleChamps {
  if (!attendus.some((c) => c.type === 'signature')) {
    return { ok: false, message: 'Ce document ne comporte aucun champ de signature.', manquants: [] }
  }
  const parId = new Map(remplis.map((r) => [r.id, r.valeur]))
  const manquants: string[] = []
  const champs: ChampControle[] = attendus.map((c) => {
    if (c.type === 'date') return { ...c, valeur: dateSignature(maintenant) }
    const valeur = parId.get(c.id)
    const vide = !(valeur ?? '').trim()
    const obligatoire = c.type === 'signature' || c.obligatoire !== false
    if (!valeurValide(c.type, valeur) && (obligatoire || !vide)) manquants.push(c.id)
    return { ...c, valeur: (valeur ?? '').trim() }
  })
  if (manquants.length) {
    const types = [...new Set(attendus.filter((c) => manquants.includes(c.id)).map((c) => LIBELLES_CHAMPS[c.type]))]
    return { ok: false, message: `Champ${manquants.length > 1 ? 's' : ''} à compléter : ${types.join(', ')}.`, manquants }
  }
  return { ok: true, champs }
}

/** Adresse masquée pour l'affichage : « m…e@exemple.fr ». */
export function masquerEmail(email: string): string {
  const [local = '', domaine = ''] = email.split('@')
  if (!domaine) return '…'
  const debut = local.slice(0, 1)
  const fin = local.length > 2 ? local.slice(-1) : ''
  return `${debut}…${fin}@${domaine}`
}

/** Mention de qualité affichée sous le nom du signataire : la qualité saisie, sinon dérivée du type, de la fonction et de la société. */
export function qualiteSignataire(s: Pick<Signataire, 'type' | 'qualite' | 'fonction' | 'societe'>): string {
  const q = (s.qualite ?? '').trim()
  if (q) return q
  const fonction = (s.fonction ?? '').trim()
  const societe = (s.societe ?? '').trim()
  const pour = societe ? ` pour ${societe}` : ''
  switch (s.type) {
    case 'particulier':
      return 'Signataire à titre personnel'
    case 'dirigeant':
      return `${fonction || 'Dirigeant'}${societe ? ` de ${societe}` : ''}`
    case 'representant':
      return `${fonction || 'Représentant'}${pour}`
    case 'interlocuteur':
      return `${fonction || 'Interlocuteur'}${pour}`
    default:
      return [fonction, societe].filter(Boolean).join(' · ')
  }
}

export const COMMENTAIRE_REFUS_MAX = 500

export function motifRefusValide(motif: unknown): motif is MotifRefus {
  return typeof motif === 'string' && (MOTIFS_REFUS as readonly string[]).includes(motif)
}

export type ControleRefus = { ok: true; motif: MotifRefus; commentaire: string } | { ok: false; message: string }

/**
 * Refus motivé : un motif de la liste du contrat, un commentaire libre (500 caractères au plus),
 * obligatoire pour « Autre motif ».
 */
export function validerRefus(entree: { motif?: unknown; commentaire?: unknown }): ControleRefus {
  if (!motifRefusValide(entree.motif)) return { ok: false, message: 'Choisissez un motif dans la liste.' }
  const commentaire = typeof entree.commentaire === 'string' ? entree.commentaire.trim() : ''
  if (commentaire.length > COMMENTAIRE_REFUS_MAX) return { ok: false, message: `Commentaire trop long (${COMMENTAIRE_REFUS_MAX} caractères au maximum).` }
  if (entree.motif === 'Autre motif' && commentaire.length < 3) return { ok: false, message: 'Précisez votre motif dans le commentaire.' }
  return { ok: true, motif: entree.motif, commentaire }
}
