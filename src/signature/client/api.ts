import type { ChampSignature } from '@/signature/contrat'
import type { TypeSignataire } from '@/signature/contrat-complet'

/** Champ tel que la page le reçoit (attribué à un signataire ; absent = enveloppe à un seul signataire). */
export type ChampPage = Omit<ChampSignature, 'type'> & { type: ChampSignature['type'] | 'qualite'; signataireId?: string; obligatoire?: boolean }

/** Données de l'enveloppe fournies à la page (rendu serveur) et renvoyées par la route « ouvrir ». */
export type InfosSignature = {
  document: { titre: string; ref: string; pages: number | null; champs: ChampPage[] }
  /** `rang` : position du signataire dans l'enveloppe (0 = premier), pour sa couleur (couleurSignataire). */
  signataire: { id: string; nom: string; email: string; type: TypeSignataire; qualite: string; rang?: number }
  /** Autres signatures obligatoires encore attendues sur la même enveloppe. */
  autresRestants: number
  message: string
  statut: string
  lectureComplete: boolean
  expireLe: string
  expediteur: { nom: string; email: string; tel: string }
}

export type Reponse<T = Record<string, unknown>> = { ok: true; status: number; data: T } | { ok: false; status: number; erreur: string; message: string; data: Record<string, unknown> }

/** Appel d'une route /api/signature/<jeton>/<route> (JSON), avec le cookie de session de signature. */
export async function appelSignature<T = Record<string, unknown>>(jeton: string, route: string, corps?: unknown): Promise<Reponse<T>> {
  try {
    const r = await fetch(`/api/signature/${encodeURIComponent(jeton)}/${route}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corps ?? {}),
    })
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (r.ok) return { ok: true, status: r.status, data: data as T }
    return { ok: false, status: r.status, erreur: String(data.erreur ?? 'erreur'), message: String(data.message ?? 'Une erreur est survenue. Réessayez.'), data }
  } catch {
    return { ok: false, status: 0, erreur: 'reseau', message: 'Connexion impossible. Vérifiez votre réseau puis réessayez.', data: {} }
  }
}

export const urlDocument = (jeton: string) => `/api/signature/${encodeURIComponent(jeton)}/document`
export const urlSigne = (jeton: string) => `/api/signature/${encodeURIComponent(jeton)}/signe`
/** Ce que le téléphone a rempli depuis le dernier sondage : chaque dépôt s'applique à ses champs (même valeur). */
export type EtatDessin = { connecte: boolean; dernier: number; depots: { champs: string[]; valeur: string }[]; fin?: 'expire' }

/** Sondage court (1,5 s) : l'ordinateur relève ce que le téléphone a rempli depuis l'événement n° `depuis` (QR code unique). */
export async function lireEtatDessin(jeton: string, code: string, depuis = 0): Promise<Reponse<EtatDessin>> {
  try {
    const r = await fetch(`/api/signature/${encodeURIComponent(jeton)}/dessin?code=${encodeURIComponent(code)}&depuis=${depuis}`, { credentials: 'same-origin', cache: 'no-store' })
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (r.ok) return { ok: true, status: r.status, data: data as unknown as EtatDessin }
    return { ok: false, status: r.status, erreur: String(data.erreur ?? 'erreur'), message: String(data.message ?? 'Une erreur est survenue. Réessayez.'), data }
  } catch {
    return { ok: false, status: 0, erreur: 'reseau', message: 'Connexion impossible. Vérifiez votre réseau puis réessayez.', data: {} }
  }
}
export const PERIODE_SONDAGE_MS = 1500

/** Réponse de POST …/qr. */
export type ReponseQr = { image: string; url: string; code: string; expireLe: string; validiteMin: number }
/** Réponse de POST …/signer (plusieurs signataires possibles). */
export type ReponseSigner = { ok: true; finalise: boolean; restants: number; telecharger?: string; preuveId?: string }
