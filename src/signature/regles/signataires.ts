/**
 * Règles pures des signataires d'une enveloppe de signature : préremplissage depuis un contact,
 * mention de qualité par défaut, validation d'un signataire, champs d'un signataire, ordre séquentiel, progression.
 * Partagées par le CRM (sa logique d'interface) et le serveur (src/signature/serveur/signataires.ts). Aucun accès au DOM,
 * à la base ou au réseau. Le mot « qualifiée » n'apparaît jamais ; aucune pièce d'identité n'est demandée.
 */
import type { Signataire, TypeSignataire } from '@/signature/contrat-complet'

export const TYPES_SIGNATAIRE: { valeur: TypeSignataire; libelle: string }[] = [
  { valeur: 'particulier', libelle: 'Particulier' },
  { valeur: 'interlocuteur', libelle: 'Interlocuteur' },
  { valeur: 'dirigeant', libelle: 'Dirigeant' },
  { valeur: 'representant', libelle: 'Représentant' },
  { valeur: 'autre', libelle: 'Autre' },
]
export const LIBELLES_TYPES_SIGNATAIRE: Record<TypeSignataire, string> = Object.fromEntries(TYPES_SIGNATAIRE.map((t) => [t.valeur, t.libelle])) as Record<TypeSignataire, string>

/** Couleurs des champs par signataire : nuances utilisées par le CRM pour les champs de l'éditeur. */
export const COULEURS_SIGNATAIRES = ['#DC2626', '#3730A3', '#15803D', '#B45309', '#0E7490', '#6B7280'] as const
export const couleurSignataire = (index: number): string => COULEURS_SIGNATAIRES[((index % COULEURS_SIGNATAIRES.length) + COULEURS_SIGNATAIRES.length) % COULEURS_SIGNATAIRES.length]!

/** Signataire tel que le CRM le saisit (doc.sig.signataires[]) : le statut est posé par le serveur. */
export type SignataireSaisi = Omit<Signataire, 'statut'> & { statut?: Signataire['statut']; signeLe?: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

export const emailValide = (email: string): boolean => EMAIL_RE.test(email.trim())

/** « signant au nom de la société ABC en qualité de directeur » ; vide sans société. */
export function qualiteParDefaut(societe: string | undefined, fonction: string | undefined): string {
  const s = texte(societe)
  if (!s) return ''
  const f = texte(fonction)
  return `signant au nom de la société ${s}${f ? ` en qualité de ${f}` : ''}`
}

/** Type par défaut : particulier sans entreprise, interlocuteur sinon. */
export const typeParDefaut = (societe: string | undefined): TypeSignataire => (texte(societe) ? 'interlocuteur' : 'particulier')

/** « Prénom Nom », sinon la société, sinon l'e-mail. */
export function nomSignataire(s: { prenom: string; nom: string; societe?: string | null; email?: string | null }): string {
  return [texte(s.prenom), texte(s.nom)].filter(Boolean).join(' ') || texte(s.societe) || texte(s.email)
}

/**
 * Préremplissage depuis un contact du CRM (prenom, nom, entreprise, fonction, email, tel).
 * `options.email` : adresse saisie dans la fenêtre d'envoi (prioritaire) ; `options.id` : identifiant à poser.
 */
export function signataireDepuisContact(contact: Record<string, unknown> | null | undefined, options: { id?: string; email?: string } = {}): SignataireSaisi {
  const c = contact ?? {}
  const societe = texte(c.entreprise)
  const fonction = texte(c.fonction)
  return {
    id: options.id ?? '',
    type: typeParDefaut(societe),
    prenom: texte(c.prenom),
    nom: texte(c.nom),
    societe,
    fonction,
    role: '',
    email: texte(options.email) || texte(c.email),
    telephone: texte(c.tel),
    qualite: qualiteParDefaut(societe, fonction),
    obligatoire: true,
  }
}

/** Message d'erreur d'un signataire saisi, ou null s'il est complet. */
export function erreurSignataire(s: Partial<SignataireSaisi>): string | null {
  if (!nomSignataire({ prenom: s.prenom ?? '', nom: s.nom ?? '', societe: s.societe })) return 'Indiquez le prénom et le nom du signataire.'
  if (!emailValide(s.email ?? '')) return 'Adresse e-mail du signataire invalide.'
  return null
}

/**
 * Liste de signataires lue dans doc.sig.signataires[] (données d'un appareil : forme vérifiée, valeurs tronquées).
 * Sans liste exploitable : le signataire de secours (contact), s'il a une adresse.
 */
export function normaliserSignataires(brut: unknown, secours: SignataireSaisi | null): SignataireSaisi[] {
  const liste: SignataireSaisi[] = []
  if (Array.isArray(brut)) {
    for (const [i, x] of brut.entries()) {
      if (!x || typeof x !== 'object') continue
      const o = x as Record<string, unknown>
      const email = texte(o.email)
      if (!emailValide(email)) continue
      const societe = texte(o.societe).slice(0, 120)
      const fonction = texte(o.fonction).slice(0, 120)
      const type = TYPES_SIGNATAIRE.some((t) => t.valeur === o.type) ? (o.type as TypeSignataire) : typeParDefaut(societe)
      const ordre = typeof o.ordre === 'number' && Number.isFinite(o.ordre) ? Math.trunc(o.ordre) : undefined
      liste.push({
        id: texte(o.id) || `s${i + 1}`,
        type,
        prenom: texte(o.prenom).slice(0, 80),
        nom: texte(o.nom).slice(0, 80),
        societe,
        fonction,
        role: texte(o.role).slice(0, 120),
        email,
        telephone: texte(o.telephone).slice(0, 40),
        qualite: (typeof o.qualite === 'string' ? o.qualite.trim() : qualiteParDefaut(societe, fonction)).slice(0, 300),
        ...(ordre !== undefined ? { ordre } : {}),
        obligatoire: o.obligatoire !== false,
      })
    }
  }
  if (liste.length) return liste
  return secours && emailValide(secours.email) ? [secours] : []
}

/** Un champ est obligatoire s'il le dit ; sans indication (enveloppe à signataire unique), seule la signature l'est. */
export const champObligatoire = (c: { type: string; obligatoire?: boolean }): boolean => (typeof c.obligatoire === 'boolean' ? c.obligatoire : c.type === 'signature')

/**
 * Champs d'un signataire. Les champs sans `signataireId` (enveloppes à signataire unique) appartiennent au signataire
 * principal (le premier).
 */
export function champsDuSignataire<C extends { signataireId?: string }>(champs: C[], signataireId: string, principal: boolean): C[] {
  return champs.filter((c) => c.signataireId === signataireId || (principal && !c.signataireId))
}

/** Validation du CRM : signataires obligatoires sans champ « Signature » obligatoire qui leur soit attribué. */
export function signatairesSansSignature<S extends Pick<SignataireSaisi, 'id' | 'obligatoire'>>(champs: { type: string; signataireId?: string; obligatoire?: boolean }[], signataires: S[]): S[] {
  return signataires.filter((s) => s.obligatoire !== false && !champs.some((c) => c.type === 'signature' && c.signataireId === s.id && champObligatoire(c)))
}

/** État minimal d'un signataire (forme du contrat ou ligne de la table : statut texte, ordre nul possible). */
type Etat = { id: string; obligatoire: boolean; statut: string; ordre?: number | null }
const enCours = (s: Etat): boolean => s.statut !== 'signe' && s.statut !== 'refuse'

/** Vrai quand tous les signataires obligatoires ont signé (les facultatifs ne retiennent pas la finalisation). */
export const toutObligatoireSigne = (signataires: Etat[]): boolean => signataires.length > 0 && signataires.every((s) => !s.obligatoire || s.statut === 'signe')

/**
 * Signataires à qui envoyer le lien maintenant : tous ceux qui n'ont pas encore signé, ou, en ordre séquentiel
 * (au moins un `ordre` renseigné), ceux du plus petit ordre restant ; un signataire sans ordre passe en dernier.
 */
export function signatairesANotifier<S extends Etat>(signataires: S[]): S[] {
  const restants = signataires.filter(enCours)
  if (!restants.length || !signataires.some((s) => typeof s.ordre === 'number')) return restants
  const rang = (s: Etat) => (typeof s.ordre === 'number' ? s.ordre : Number.POSITIVE_INFINITY)
  const min = Math.min(...restants.map(rang))
  return restants.filter((s) => rang(s) === min)
}

export const estSonTour = (signataire: Etat, signataires: Etat[]): boolean => signatairesANotifier(signataires).some((s) => s.id === signataire.id)

/** « signé par 1 signataire sur 3 » (fiche Documents) ; vide avec un seul signataire. */
export function progressionSignataires(signataires: Etat[]): string {
  if (signataires.length < 2) return ''
  const n = signataires.filter((s) => s.statut === 'signe').length
  return `signé par ${n} signataire${n > 1 ? 's' : ''} sur ${signataires.length}`
}
