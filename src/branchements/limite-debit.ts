/**
 * Limites anti-abus (essais de code, envois de code, requêtes par adresse IP), persistées dans la table `limites_debit`.
 * Fonctionne tel quel ; 🔌 remplaçable par votre propre limiteur (Redis…) tant que les signatures restent les mêmes.
 */
import { eq } from 'drizzle-orm'
import { db } from '@/branchements/base'
import { limitesDebit } from '@/schema'

export type RegleLimite = { max: number; fenetreSec: number; blocageSec: number }
export type EtatLimite = { compte: number; fenetreDebut: Date; bloqueJusqua: Date | null }
export type DecisionLimite = {
  autorise: boolean
  /** Secondes avant de pouvoir réessayer (0 si autorisé). */
  reessayerDansSec: number
  /** Vrai seulement pour la tentative qui déclenche le blocage (une seule fois par fenêtre). */
  nouveauBlocage: boolean
  etat: EtatLimite
}

/**
 * Compte une tentative. Fenêtre fixe qui repart à zéro après `fenetreSec` ;
 * au-delà de `max` tentatives dans la fenêtre, blocage pendant `blocageSec`.
 */
export function evaluerLimite(etat: EtatLimite | null, maintenant: Date, regle: RegleLimite): DecisionLimite {
  const t = maintenant.getTime()
  if (etat?.bloqueJusqua && etat.bloqueJusqua.getTime() > t) {
    return {
      autorise: false,
      reessayerDansSec: Math.ceil((etat.bloqueJusqua.getTime() - t) / 1000),
      nouveauBlocage: false,
      etat,
    }
  }
  const fenetreExpiree = !etat || t - etat.fenetreDebut.getTime() >= regle.fenetreSec * 1000
  if (fenetreExpiree) {
    return { autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte: 1, fenetreDebut: maintenant, bloqueJusqua: null } }
  }
  const compte = etat.compte + 1
  if (compte > regle.max) {
    const bloqueJusqua = new Date(t + regle.blocageSec * 1000)
    return {
      autorise: false,
      reessayerDansSec: regle.blocageSec,
      nouveauBlocage: true,
      etat: { compte, fenetreDebut: etat.fenetreDebut, bloqueJusqua },
    }
  }
  return { autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte, fenetreDebut: etat.fenetreDebut, bloqueJusqua: null } }
}

/** Blocage en cours ? Renvoie le nombre de secondes restantes (0 si rien ne bloque). Ne compte rien. */
export function blocageRestantSec(etat: EtatLimite | null, maintenant: Date): number {
  const fin = etat?.bloqueJusqua?.getTime() ?? 0
  return fin > maintenant.getTime() ? Math.ceil((fin - maintenant.getTime()) / 1000) : 0
}

/**
 * Compte un échec (et non une tentative) : dès que `max` échecs sont atteints dans la fenêtre,
 * blocage pendant `blocageSec`. Sert à la limite globale des codes de secours.
 */
export function compterEchec(etat: EtatLimite | null, maintenant: Date, regle: RegleLimite): DecisionLimite {
  const t = maintenant.getTime()
  if (etat && blocageRestantSec(etat, maintenant) > 0) {
    return { autorise: false, reessayerDansSec: blocageRestantSec(etat, maintenant), nouveauBlocage: false, etat }
  }
  const fenetreExpiree = !etat || t - etat.fenetreDebut.getTime() >= regle.fenetreSec * 1000
  const compte = fenetreExpiree ? 1 : etat.compte + 1
  const fenetreDebut = fenetreExpiree ? maintenant : etat.fenetreDebut
  if (compte >= regle.max) {
    return {
      autorise: false,
      reessayerDansSec: regle.blocageSec,
      nouveauBlocage: true,
      etat: { compte, fenetreDebut, bloqueJusqua: new Date(t + regle.blocageSec * 1000) },
    }
  }
  return { autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte, fenetreDebut, bloqueJusqua: null } }
}

/** « 3 600 s » → « 1 h », « 840 s » → « 14 min ». */
export function dureeLisible(secondes: number): string {
  if (secondes < 60) return `${Math.max(1, Math.ceil(secondes))} s`
  const minutes = Math.ceil(secondes / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
}

/* ------------------------------------------------------------------ */
/* Requêtes : IP, appareil, redirection                               */
/* ------------------------------------------------------------------ */

export const IP_INCONNUE = 'inconnue'

/**
 * IP du client derrière nginx : uniquement l'en-tête X-Real-IP, que nginx pose avec $remote_addr
 * (il écrase toute valeur envoyée par le client). X-Forwarded-For est ignoré : le client peut y
 * écrire n'importe quoi. Sans X-Real-IP → « inconnue ».
 */
export async function verifierLimite(cle: string, regle: RegleLimite, maintenant = new Date()): Promise<DecisionLimite> {
  return db().transaction(async (tx) => {
    await tx.insert(limitesDebit).values({ cle, compte: 0, fenetreDebut: maintenant }).onConflictDoNothing()
    const [ligne] = await tx.select().from(limitesDebit).where(eq(limitesDebit.cle, cle)).for('update')
    const decision = evaluerLimite(ligne ?? null, maintenant, regle)
    await tx.update(limitesDebit).set(decision.etat).where(eq(limitesDebit.cle, cle))
    return decision
  })
}

/** Secondes de blocage restantes pour `cle` (0 si rien ne bloque). Lecture seule : ne compte rien. */
export async function lireBlocage(cle: string, maintenant = new Date()): Promise<number> {
  const [ligne] = await db().select().from(limitesDebit).where(eq(limitesDebit.cle, cle)).limit(1)
  return blocageRestantSec(ligne ?? null, maintenant)
}

/** Compte un échec pour `cle` (voir compterEchec) ; bloque dès que `regle.max` échecs sont atteints. */
export async function enregistrerEchec(cle: string, regle: RegleLimite, maintenant = new Date()): Promise<DecisionLimite> {
  return db().transaction(async (tx) => {
    await tx.insert(limitesDebit).values({ cle, compte: 0, fenetreDebut: maintenant }).onConflictDoNothing()
    const [ligne] = await tx.select().from(limitesDebit).where(eq(limitesDebit.cle, cle)).for('update')
    // Ligne fraîchement créée (compte 0) : traitée comme une nouvelle fenêtre.
    const etat = ligne && ligne.compte > 0 ? ligne : null
    const decision = compterEchec(etat, maintenant, regle)
    await tx.update(limitesDebit).set(decision.etat).where(eq(limitesDebit.cle, cle))
    return decision
  })
}

/** Remet le compteur à zéro (ex. après un code de secours correct). */
export async function reinitialiserLimite(cle: string): Promise<void> {
  await db().delete(limitesDebit).where(eq(limitesDebit.cle, cle))
}
