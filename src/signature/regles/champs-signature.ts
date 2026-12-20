/**
 * CONTRAT PARTAGÉ — règles communes à l'éditeur de champs du CRM et à la page de signature du client.
 * Pur, sans dépendance. À modifier en gardant les deux côtés alignés.
 *
 * Choix de conception :
 * - Taille des éléments réduite proportionnellement (facteur ECHELLE_CHAMPS) côté CRM ET côté client.
 * - Une seule couleur par signataire, partout (liste des éléments, champs posés, encadrés côté client) :
 *   couleurSignataire(index) de src/signature/regles/signataires.ts (aucune autre palette).
 * - Paraphes automatiques : TOUTES les pages, en BAS À DROITE ; plusieurs signataires côte à côte vers la gauche,
 *   jamais superposés. Le client dessine ses initiales UNE fois : elles remplissent tous ses paraphes.
 * - Libellés en capitales dans les encadrés côté client : LIBELLES_ENCADRES.
 */

/** Facteur de réduction appliqué aux tailles par défaut des champs (CRM) et aux encadrés (client). */
export const ECHELLE_CHAMPS = 0.8

/** Tailles par défaut, en % de la page (largeur, hauteur), AVANT réduction : multiplier par ECHELLE_CHAMPS. */
export const TAILLES_CHAMPS_BASE: Record<string, { w: number; h: number }> = {
  signature: { w: 30, h: 9 },
  paraphe: { w: 10, h: 5 },
  date: { w: 18, h: 4 },
  nom: { w: 26, h: 4 },
  mention: { w: 30, h: 5 },
  qualite: { w: 34, h: 4 },
  texte: { w: 26, h: 4 },
  case: { w: 4, h: 3 },
}

/** Taille réduite d'un type de champ (en % de la page). */
export function tailleChamp(type: string): { w: number; h: number } {
  const b = TAILLES_CHAMPS_BASE[type] ?? TAILLES_CHAMPS_BASE.texte!
  return { w: +(b.w * ECHELLE_CHAMPS).toFixed(2), h: +(b.h * ECHELLE_CHAMPS).toFixed(2) }
}

/** Marges des paraphes automatiques, en % de la page. */
export const MARGE_PARAPHE = { droite: 3, bas: 2.5, ecart: 1.5 }

/**
 * Position du paraphe automatique d'un signataire sur une page : en bas à droite ; le signataire n° rang (0 = le
 * premier) est décalé vers la gauche de (largeur + écart) × rang. Coordonnées du coin haut-gauche, en % de la page.
 */
export function positionParaphe(rang: number): { x: number; y: number; w: number; h: number } {
  const { w, h } = tailleChamp('paraphe')
  const x = 100 - MARGE_PARAPHE.droite - w - rang * (w + MARGE_PARAPHE.ecart)
  const y = 100 - MARGE_PARAPHE.bas - h
  return { x: +x.toFixed(2), y: +y.toFixed(2), w, h }
}

/** Marqueur des paraphes posés automatiquement (pour pouvoir tous les retirer d'un coup). */
export const ORIGINE_PARAPHE_AUTO = 'auto' as const

/**
 * Paraphes automatiques d'un signataire sur toutes les pages : un champ par page, en bas à droite,
 * décalé selon son rang parmi les signataires (pas de superposition). `nouvelId` fournit les identifiants.
 */
export function parapheSurToutesLesPages<C>(
  pages: number,
  signataireId: string,
  rang: number,
  nouvelId: () => string,
  fabriquer: (c: { id: string; type: 'paraphe'; page: number; x: number; y: number; w: number; h: number; signataireId: string; obligatoire: true; origine: typeof ORIGINE_PARAPHE_AUTO }) => C,
): C[] {
  const p = positionParaphe(rang)
  return Array.from({ length: Math.max(0, pages) }, (_, i) =>
    fabriquer({ id: nouvelId(), type: 'paraphe', page: i + 1, ...p, signataireId, obligatoire: true, origine: ORIGINE_PARAPHE_AUTO }),
  )
}

/** Retire tous les paraphes automatiques d'un signataire (la case « Paraphe » décochée). */
export function retirerParaphesAuto<C extends { type: string; signataireId?: string; origine?: string }>(champs: C[], signataireId: string): C[] {
  return champs.filter((c) => !(c.type === 'paraphe' && c.origine === ORIGINE_PARAPHE_AUTO && (c.signataireId ?? '') === signataireId))
}

/** Le signataire a-t-il ses paraphes automatiques posés ? (état de la case dans la liste des éléments) */
export const aParaphesAuto = (champs: { type: string; signataireId?: string; origine?: string }[], signataireId: string): boolean =>
  champs.some((c) => c.type === 'paraphe' && c.origine === ORIGINE_PARAPHE_AUTO && (c.signataireId ?? '') === signataireId)

/** Libellés en grosses capitales grises dans les encadrés à remplir (page client, téléphone et ordinateur). */
export const LIBELLES_ENCADRES: Record<string, string> = {
  signature: 'SIGNATURE',
  paraphe: 'INITIALES',
  date: 'DATE',
  nom: 'NOM',
  mention: 'BON POUR ACCORD',
  qualite: 'QUALITÉ',
  texte: 'TEXTE',
  case: '',
}

/** Champs « dessinés » (remplis par un dessin) : les paraphes d'un signataire partagent UN seul dessin d'initiales. */
export const TYPES_DESSINES = ['signature', 'paraphe'] as const
export const estDessine = (type: string): boolean => (TYPES_DESSINES as readonly string[]).includes(type)
