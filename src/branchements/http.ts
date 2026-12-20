/**
 * 🔌 À BRANCHER — petits outils HTTP des routes de signature (Next.js App Router : Request / NextResponse).
 * Si votre CRM n'est pas en Next.js, réécrivez ces fonctions avec votre framework (même rôle, même réponse JSON).
 */
import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { env } from '@/branchements/env'
import { dureeLisible } from '@/branchements/limite-debit'

const SANS_CACHE = { 'Cache-Control': 'no-store' }

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: SANS_CACHE })
}

export function erreur(status: number, code: string, message: string, extra?: Record<string, unknown>): NextResponse {
  return json({ erreur: code, message, ...extra }, status)
}

export type HostKind = 'crm' | 'espace'

/**
 * Quel site sert la requête : 'crm' (votre back-office, CRM_URL) ou 'espace' (pages publiques de signature, ESPACE_URL).
 * Comparaison sur le nom d'hôte (sans le port). Si les deux adresses ont le même hôte, 'espace' l'emporte : la route
 * d'exemple « vérifier un PDF » ne passe alors jamais par le contrôle d'accès du CRM (à adapter).
 * 🔌 Adaptez si votre CRM sert ces pages autrement (sous-domaine, préfixe de chemin…).
 */
export function hostKind(host: string | null | undefined): HostKind | null {
  const h = (host ?? '').toLowerCase().split(':')[0] ?? ''
  const de = (u: string) => (URL.canParse(u) ? new URL(u).hostname.toLowerCase() : '')
  if (h && h === de(env().ESPACE_URL)) return 'espace'
  if (h && h === de(env().CRM_URL)) return 'crm'
  return null
}

/** Routes du back-office : hôte du CRM, et Origin (s'il est présent) égale au CRM pour une écriture. */
export function gardeCrm(req: Request): NextResponse | null {
  if (hostKind(req.headers.get('host')) !== 'crm') return new NextResponse(null, { status: 404 })
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origine = req.headers.get('origin')
    if (origine && origine !== new URL(env().CRM_URL).origin) return erreur(403, 'origine_refusee', 'Requête refusée : origine inattendue.')
  }
  return null
}

export type Corps<T> = { ok: true; data: T } | { ok: false; reponse: NextResponse }

/** Corps JSON (64 Ko au plus) validé par un schéma Zod. */
export async function lireCorps<S extends z.ZodType>(req: Request, schema: S): Promise<Corps<z.infer<S>>> {
  let brut: unknown
  try {
    const texte = await req.text()
    if (texte.length > 64_000) return { ok: false, reponse: erreur(413, 'trop_gros', 'Requête trop volumineuse.') }
    brut = texte ? JSON.parse(texte) : {}
  } catch {
    return { ok: false, reponse: erreur(400, 'json_invalide', 'Requête mal formée.') }
  }
  const r = schema.safeParse(brut, { error: () => 'Données invalides.' })
  if (!r.success) return { ok: false, reponse: erreur(400, 'entree_invalide', r.error.issues[0]?.message ?? 'Données invalides.') }
  return { ok: true, data: r.data }
}

export type Octets = { ok: true; octets: Uint8Array } | { ok: false; reponse: NextResponse }

/** Corps brut sans dépasser `max` octets (413 dès le dépassement, sans tout charger). */
export async function lireOctets(req: Request, max: number): Promise<Octets> {
  const trop = (): Octets => ({ ok: false, reponse: erreur(413, 'trop_gros', 'Requête trop volumineuse.') })
  const annonce = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(annonce) && annonce > max) return trop()
  if (!req.body) return { ok: true, octets: new Uint8Array() }
  const lecteur = req.body.getReader()
  const morceaux: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lecteur.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await lecteur.cancel().catch(() => {})
      return trop()
    }
    morceaux.push(value)
  }
  const octets = new Uint8Array(total)
  let pos = 0
  for (const m of morceaux) {
    octets.set(m, pos)
    pos += m.byteLength
  }
  return { ok: true, octets }
}

/**
 * Adresse IP du visiteur (journal de preuve, limites anti-abus).
 * 🔌 Ici : en-tête X-Real-IP posé par votre mandataire inverse (nginx : `proxy_set_header X-Real-IP $remote_addr;`).
 * Ne jamais lire la première valeur de X-Forwarded-For : le visiteur peut l'inventer.
 */
export function ipRequete(req: Request): string {
  const reelle = req.headers.get('x-real-ip')?.trim()
  return reelle ? reelle.slice(0, 64) : 'inconnue'
}

/** Réponse 429 « Trop d'essais » avec l'en-tête Retry-After. */
export function reponseTropDEssais(reessayerDansSec: number): NextResponse {
  return NextResponse.json(
    { erreur: 'trop_d_essais', message: `Trop d'essais. Réessayez dans ${dureeLisible(reessayerDansSec)}.`, reessayerDansSec },
    { status: 429, headers: { ...SANS_CACHE, 'Retry-After': String(reessayerDansSec) } },
  )
}
