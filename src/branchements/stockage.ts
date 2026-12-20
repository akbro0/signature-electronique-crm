/**
 * Emplacement des fichiers (partagé par les routes et le worker, sans « server-only ») :
 * STORAGE_DIR/aa/bb/<sha256> (original), <sha256>.display.jpg, <sha256>.thumb.jpg ;
 * envois en cours : STORAGE_DIR/tmp/<sha256>/<index>.part (+ meta.json).
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export type Version = 'orig' | 'display' | 'thumb'

export function dossierStockage(brut: string): string {
  return resolve(process.cwd(), brut)
}

export function cheminFichier(dossier: string, sha256: string, v: Version = 'orig'): string {
  const base = join(dossier, sha256.slice(0, 2), sha256.slice(2, 4), sha256)
  return v === 'orig' ? base : `${base}.${v}.jpg`
}

export function dossierEnvoi(dossier: string, sha256: string): string {
  return join(dossier, 'tmp', sha256)
}

/** Supprime les envois inachevés depuis plus de `ageMs` (24 h par défaut). Renvoie le nombre supprimé. */
export async function nettoyerEnvoisAbandonnes(dossier: string, ageMs = 24 * 3600_000, maintenant = Date.now()): Promise<number> {
  const tmp = join(dossier, 'tmp')
  let noms: string[]
  try {
    noms = await readdir(tmp)
  } catch {
    return 0
  }
  let n = 0
  for (const nom of noms) {
    const chemin = join(tmp, nom)
    try {
      const s = await stat(chemin)
      if (maintenant - s.mtimeMs > ageMs) {
        await rm(chemin, { recursive: true, force: true })
        n++
      }
    } catch {
      /* déjà supprimé */
    }
  }
  return n
}
