/** Délai maximal d'un minuteur de relance (1 h) : une échéance plus lointaine est revérifiée à chaque heure. */
export const RELANCE_MAX_MS = 3_600_000

/** Délai d'un minuteur pour une échéance (ms) : 1 s au moins, 1 h au plus. */
export function delaiRelance(echeance: number, maintenant: number = Date.now()): number {
  return Math.min(RELANCE_MAX_MS, Math.max(1000, echeance - maintenant + 500))
}
