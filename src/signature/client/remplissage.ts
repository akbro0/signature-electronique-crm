/**
 * Remplissage des encadrés du signataire (page de signature : ordinateur et téléphone). Règles pures, sans DOM ni réseau.
 * - Un dessin (signature ou initiales) remplit TOUS les champs du même type du signataire (contrat champs-signature :
 *   les initiales sont dessinées une seule fois) ; chaque champ reste distinct, avec la même valeur.
 * - La date est automatique ; les autres champs se remplissent un par un.
 */
import { estDessine, LIBELLES_ENCADRES } from '@/signature/regles/champs-signature'
import { LIBELLES_CHAMPS, MENTION_ATTENDUE, valeurValide } from '@/signature/regles/signature'

export type ChampRemplissable = { id: string; type: string; page: number }
export type Valeurs = Record<string, string>

/** Ordre d'affichage des types (en-tête « Reste à faire », liste du téléphone). */
export const ORDRE_TYPES = ['signature', 'paraphe', 'mention', 'nom', 'qualite', 'texte', 'case', 'date'] as const

const rang = (type: string) => {
  const i = (ORDRE_TYPES as readonly string[]).indexOf(type)
  return i < 0 ? ORDRE_TYPES.length : i
}

/** Champs qui recevront la valeur saisie pour `champ` : tous ceux du même type s'il est dessiné, sinon lui seul. */
export function ciblesDe<C extends ChampRemplissable>(champs: C[], champ: Pick<C, 'id' | 'type'>): C[] {
  if (estDessine(champ.type)) return champs.filter((c) => c.type === champ.type)
  return champs.filter((c) => c.id === champ.id)
}

/** Nouvelles valeurs après la saisie de `valeur` pour `champ` (un dessin d'initiales → tous les paraphes). */
export function appliquerValeur<C extends ChampRemplissable>(champs: C[], valeurs: Valeurs, champ: Pick<C, 'id' | 'type'>, valeur: string): Valeurs {
  const suite = { ...valeurs }
  for (const c of ciblesDe(champs, champ)) suite[c.id] = valeur
  return suite
}

/** Le champ est-il rempli ? (date : toujours, elle est automatique) */
export const estRempli = (c: Pick<ChampRemplissable, 'type'> & { id: string }, valeurs: Valeurs): boolean =>
  c.type === 'date' || valeurValide(c.type as Parameters<typeof valeurValide>[0], valeurs[c.id])

/** Champs encore à remplir, dans l'ordre du document (page, puis ordre de la liste). */
export function restants<C extends ChampRemplissable>(champs: C[], valeurs: Valeurs): C[] {
  return champs.filter((c) => !estRempli(c, valeurs)).sort((a, b) => a.page - b.page)
}

export type CompteurType = { type: string; libelle: string; nombre: number; premier: string }

/** Ce qui reste à faire, par type (en-tête fixe) : « Signature 1 », « Initiales 3 »… ; `premier` = id du premier champ manquant. */
export function compteursRestants(champs: ChampRemplissable[], valeurs: Valeurs): CompteurType[] {
  const parType = new Map<string, CompteurType>()
  for (const c of restants(champs, valeurs)) {
    const x = parType.get(c.type)
    if (x) x.nombre += 1
    else parType.set(c.type, { type: c.type, libelle: libelleType(c.type), nombre: 1, premier: c.id })
  }
  return [...parType.values()].sort((a, b) => rang(a.type) - rang(b.type))
}

/** Libellé court d'un type pour l'en-tête et la liste (« Initiales » pour le paraphe, comme dans les encadrés). */
export function libelleType(type: string): string {
  if (type === 'paraphe') return 'Initiales'
  return (LIBELLES_CHAMPS as Record<string, string>)[type] ?? type
}

/** Libellé en capitales affiché dans un encadré vide (contrat : LIBELLES_ENCADRES). */
export const libelleEncadre = (type: string): string => LIBELLES_ENCADRES[type] ?? ''

/** « Votre signature sera apposée à 3 endroits » ; vide s'il n'y a qu'un champ de ce type. */
export function messageApposition(type: string, nombre: number): string {
  if (nombre <= 1) return ''
  if (type === 'paraphe') return `Vos initiales seront apposées à ${nombre} endroits`
  if (type === 'signature') return `Votre signature sera apposée à ${nombre} endroits`
  return ''
}

/** Erreur d'une saisie au clavier (affichée DANS la fenêtre de saisie) ; null si la valeur est acceptée. */
export function erreurSaisie(type: string, valeur: string): string | null {
  if (valeurValide(type as Parameters<typeof valeurValide>[0], valeur.trim())) return null
  if (type === 'mention') return `Saisissez exactement « ${MENTION_ATTENDUE} ».`
  return 'Complétez ce champ.'
}

/** Regroupe les champs pour la liste du téléphone : UN élément par type dessiné, un élément par autre champ. */
export function elementsAFaire<C extends ChampRemplissable>(champs: C[]): { cle: string; type: string; champs: C[] }[] {
  const out: { cle: string; type: string; champs: C[] }[] = []
  const vus = new Set<string>()
  const tries = [...champs].sort((a, b) => rang(a.type) - rang(b.type) || a.page - b.page)
  for (const c of tries) {
    if (estDessine(c.type)) {
      if (vus.has(c.type)) continue
      vus.add(c.type)
      out.push({ cle: c.type, type: c.type, champs: champs.filter((x) => x.type === c.type) })
    } else out.push({ cle: c.id, type: c.type, champs: [c] })
  }
  return out
}
