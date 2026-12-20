/** Journaux sobres du worker d'exemple (le gestionnaire de services ajoute déjà la date). 🔌 Branchez votre propre journal. */
export function journal(message: string): void {
  console.log(`[worker] ${message}`)
}

export function journalErreur(message: string, e?: unknown): void {
  const detail = e instanceof Error ? e.message : e === undefined ? '' : String(e)
  console.error(`[worker] ${message}${detail ? ` : ${detail}` : ''}`)
}
