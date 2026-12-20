import 'server-only'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import QRCode from 'qrcode'
import { uuidv7 } from 'uuidv7'
import { evenementsPreuve, jetonsDessin } from '@/schema'
import { CODE_DESSIN_FORMAT, dessinValide, IMAGE_MAX } from '@/signature/regles/signature'
import { QR_VALIDITE_MIN, SIGNATAIRE_IMPLICITE, type Origine } from '@/signature/contrat-complet'
import { lireFichier, stockerFichier } from '@/branchements/documents-crm'
import { hacherJeton } from '@/signature/serveur/enveloppes'
import { journaliser } from '@/signature/serveur/journal'
import type { Contexte, Executeur } from '@/signature/serveur/types'

/** Identifiant d'un signataire pour les jetons de dessin et le journal : le sien, ou SIGNATAIRE_IMPLICITE pour le signataire virtuel (enveloppe à signataire unique). */
export const idDessin = (s: { id: string }): string => s.id || SIGNATAIRE_IMPLICITE
export { SIGNATAIRE_IMPLICITE }

/**
 * QR code UNIQUE (recommandé sur ordinateur) : le signataire scanne UN code et remplit sur son téléphone TOUS ses encadrés
 * (signature, initiales, mention, nom, cases, texte, qualité). Jeton court (table `jetons_dessin`) : 10 min, lié à
 * l'enveloppe ET au signataire ; la SESSION téléphone est à usage unique (le premier téléphone qui l'ouvre la garde,
 * cookie dont seule l'empreinte est journalisée), mais elle accepte plusieurs dépôts pendant ses 10 min.
 * Les dessins (PNG transparents) sont stockés par empreinte et journalisés champ par champ (« dessin_valide », origine).
 */

export const CODE_DESSIN_OCTETS = 16

export type JetonDessin = typeof jetonsDessin.$inferSelect

export const hacherCode = (code: string): string => hacherJeton(code)

/** Adresse ouverte par le QR code : ESPACE_URL/signer/<jeton>/dessin/<code>. */
export function urlDessin(espaceUrl: string, jeton: string, code: string, type: 'signature' | 'paraphe' = 'signature'): string {
  return `${espaceUrl.replace(/\/$/, '')}/signer/${encodeURIComponent(jeton)}/dessin/${encodeURIComponent(code)}${type === 'paraphe' ? '?t=paraphe' : ''}`
}

/** Image PNG du QR code (data URL), générée côté serveur. */
export async function genererQr(url: string): Promise<string> {
  return QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 240, color: { dark: '#1F2937', light: '#FFFFFF' } })
}

/** Crée un jeton court ; le code en clair n'est renvoyé qu'ici (il figure dans le QR code affiché à l'ordinateur). */
export async function creerJetonDessin(ex: Executeur, lien: { enveloppeId: string; signataireId: string }, maintenant = Date.now()): Promise<{ id: string; code: string; expireLe: Date }> {
  const code = randomBytes(CODE_DESSIN_OCTETS).toString('base64url')
  const id = uuidv7()
  const expireLe = new Date(maintenant + QR_VALIDITE_MIN * 60_000)
  await ex.insert(jetonsDessin).values({ id, enveloppeId: lien.enveloppeId, signataireId: lien.signataireId, hash: hacherCode(code), expireLe, creeLe: new Date(maintenant) })
  return { id, code, expireLe }
}

export type LectureJetonDessin = { ok: true; jeton: JetonDessin } | { ok: false; raison: 'introuvable' | 'expire' | 'utilise' | 'autre_lien' }

/** Vérifie un code : format, existence, expiration, usage unique, et liaison à l'enveloppe et au signataire du lien ouvert. */
export async function verifierJetonDessin(ex: Executeur, code: string, lien: { enveloppeId: string; signataireId: string }, maintenant = Date.now()): Promise<LectureJetonDessin> {
  if (!CODE_DESSIN_FORMAT.test(code)) return { ok: false, raison: 'introuvable' }
  const [j] = await ex.select().from(jetonsDessin).where(eq(jetonsDessin.hash, hacherCode(code))).limit(1)
  if (!j) return { ok: false, raison: 'introuvable' }
  if (j.enveloppeId !== lien.enveloppeId || j.signataireId !== lien.signataireId) return { ok: false, raison: 'autre_lien' }
  if (j.utiliseLe) return { ok: false, raison: 'utilise' }
  if (j.expireLe.getTime() <= maintenant) return { ok: false, raison: 'expire' }
  return { ok: true, jeton: j }
}

/** Marque le jeton utilisé (une seule fois : false si quelqu'un l'a consommé entre-temps ou s'il a expiré). */
export async function consommerJetonDessin(ex: Executeur, id: string, maintenant = Date.now()): Promise<boolean> {
  const r = await ex
    .update(jetonsDessin)
    .set({ utiliseLe: new Date(maintenant) })
    .where(and(eq(jetonsDessin.id, id), isNull(jetonsDessin.utiliseLe), sql`${jetonsDessin.expireLe} > ${new Date(maintenant)}`))
    .returning({ id: jetonsDessin.id })
  return r.length === 1
}

export function messageJetonDessin(raison: Exclude<LectureJetonDessin, { ok: true }>['raison']): string {
  switch (raison) {
    case 'utilise':
      return 'Ce code a déjà été utilisé sur un autre appareil. Affichez un nouveau code sur votre ordinateur si besoin.'
    case 'expire':
      return `Ce code a expiré (il est valable ${QR_VALIDITE_MIN} minutes). Affichez un nouveau code sur votre ordinateur.`
    case 'autre_lien':
      return 'Ce code ne correspond pas à ce document ou à ce signataire.'
    default:
      return 'Ce code est invalide. Scannez à nouveau le QR code affiché sur votre ordinateur.'
  }
}

/** Octets PNG d'un dessin (data URL validée par dessinValide) ; null sinon. */
export function decoderDessin(valeur: string): Buffer | null {
  if (!dessinValide(valeur)) return null
  return Buffer.from(valeur.trim().slice('data:image/png;base64,'.length), 'base64')
}

export type DepotDessin = {
  enveloppeId: string
  signataireId: string
  /** Data URL PNG (fond transparent). */
  image: string
  origine: Origine
  contexte: Contexte
  /** Jeton court consommé (origine téléphone). */
  jetonDessinId?: string
  type?: 'signature' | 'paraphe'
  /** Champs remplis par ce dessin (un « dessin_valide » par champ, même image) ; aucun = un seul événement sans champ. */
  champs?: string[]
}

/** Stocke le dessin par empreinte et journalise « dessin_valide » (origine, appareil, IP du contexte qui a dessiné). */
export async function deposerDessin(ex: Executeur, dossier: string, d: DepotDessin, maintenant = Date.now()): Promise<{ sha: string }> {
  const octets = decoderDessin(d.image)
  if (!octets || octets.byteLength > IMAGE_MAX) throw new Error('dessin invalide')
  const sha = await stockerFichier(ex, dossier, octets, `${d.type ?? 'signature'}-${d.signataireId}.png`, 'image/png')
  for (const champ of d.champs?.length ? d.champs : [null]) {
    const details: Record<string, unknown> = { sha, type: d.type ?? 'signature' }
    if (champ) details.champ = champ
    if (d.jetonDessinId) details.jetonDessin = d.jetonDessinId
    await journaliser(ex, d.enveloppeId, { type: 'dessin_valide', signataireId: d.signataireId, origine: d.origine, contexte: d.contexte, details }, maintenant)
  }
  return { sha }
}

/** Dessin déposé depuis le téléphone pour un jeton court donné (lu dans le journal), ou null tant qu'il n'est pas arrivé. */
export async function dessinDuJeton(ex: Executeur, enveloppeId: string, jetonDessinId: string): Promise<{ sha: string; le: Date } | null> {
  const [l] = await ex
    .select({ details: evenementsPreuve.details, le: evenementsPreuve.le })
    .from(evenementsPreuve)
    .where(and(eq(evenementsPreuve.enveloppeId, enveloppeId), eq(evenementsPreuve.type, 'dessin_valide'), sql`${evenementsPreuve.details}->>'jetonDessin' = ${jetonDessinId}`))
    .orderBy(sql`${evenementsPreuve.n} desc`)
    .limit(1)
  const sha = l?.details && typeof l.details.sha === 'string' ? l.details.sha : null
  return sha ? { sha, le: l!.le } : null
}

/** Appareil qui a dessiné une signature (journal « dessin_valide » de l'enveloppe, par empreinte de l'image) ; null si inconnu. */
export async function origineDessin(ex: Executeur, enveloppeId: string, sha: string, signataireId?: string): Promise<Origine | null> {
  const [l] = await ex
    .select({ details: evenementsPreuve.details })
    .from(evenementsPreuve)
    .where(and(eq(evenementsPreuve.enveloppeId, enveloppeId), eq(evenementsPreuve.type, 'dessin_valide'), sql`${evenementsPreuve.details}->>'sha' = ${sha}`, signataireId ? sql`${evenementsPreuve.details}->>'signataireId' = ${signataireId}` : undefined))
    .orderBy(sql`${evenementsPreuve.n} desc`)
    .limit(1)
  const o = l?.details && typeof l.details.origine === 'string' ? l.details.origine : null
  return o === 'telephone' || o === 'ordinateur' ? o : null
}

/** Data URL du dessin stocké (pour l'ordinateur qui attend le téléphone). */
export async function lireImageDessin(dossier: string, sha: string): Promise<string | null> {
  const octets = await lireFichier(dossier, sha)
  return octets ? `data:image/png;base64,${octets.toString('base64')}` : null
}

/* Session téléphone (QR unique) : ouverte une seule fois, puis plusieurs dépôts pendant les 10 min du code. */

/** Cookie de la session téléphone : `<id du jeton de dessin>.<secret>` ; seule l'empreinte du secret est journalisée. */
export const COOKIE_TELEPHONE = 'signature_tel'

export function enTeteCookieTelephone(jetonDessinId: string, secret: string, expireLe: Date, secure: boolean): string {
  return `${COOKIE_TELEPHONE}=${jetonDessinId}.${secret}; Path=/; Expires=${expireLe.toUTCString()}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`
}

/** Cookie téléphone lu dans l'en-tête Cookie brut (`brut: true`) ou dans sa seule valeur ; null si absent ou mal formé. */
export function lireCookieTelephone(valeur: string | null | undefined, brut = false): { id: string; secret: string } | null {
  if (!valeur) return null
  let v = valeur
  if (brut) {
    v = ''
    for (const part of valeur.split(';')) {
      const [k, ...reste] = part.trim().split('=')
      if (k === COOKIE_TELEPHONE) v = reste.join('=')
    }
  }
  const m = /^([A-Za-z0-9-]{1,64})\.([A-Za-z0-9_-]{20,64})$/.exec(v)
  return m ? { id: m[1]!, secret: m[2]! } : null
}

/**
 * Ouvre la session téléphone : le jeton est marqué utilisé (une seule fois, atomique) et « qr_utilise » est journalisé
 * (origine téléphone) avec l'empreinte du secret de session. null : un autre appareil l'a déjà ouverte, ou le code a expiré.
 */
export async function ouvrirSessionTelephone(ex: Executeur, jeton: JetonDessin, contexte: Contexte, maintenant = Date.now()): Promise<{ secret: string } | null> {
  if (!(await consommerJetonDessin(ex, jeton.id, maintenant))) return null
  const secret = randomBytes(24).toString('base64url')
  await journaliser(ex, jeton.enveloppeId, { type: 'qr_utilise', signataireId: jeton.signataireId, origine: 'telephone', contexte, details: { jetonDessin: jeton.id, session: hacherCode(secret) } }, maintenant)
  return { secret }
}

export type EtatSessionTelephone = { ok: true; jeton: JetonDessin; ouverte: boolean } | { ok: false; raison: 'introuvable' | 'expire' | 'utilise' | 'autre_lien' }

const egal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * État du code pour CE téléphone : lié à l'enveloppe et au signataire, non expiré ; `ouverte` = session déjà ouverte par
 * ce téléphone (cookie conforme). Session ouverte par un AUTRE appareil (cookie absent ou différent) → « utilise ».
 */
export async function etatSessionTelephone(
  ex: Executeur,
  code: string,
  lien: { enveloppeId: string; signataireId: string },
  cookie: { id: string; secret: string } | null,
  maintenant = Date.now(),
): Promise<EtatSessionTelephone> {
  if (!CODE_DESSIN_FORMAT.test(code)) return { ok: false, raison: 'introuvable' }
  const [j] = await ex.select().from(jetonsDessin).where(eq(jetonsDessin.hash, hacherCode(code))).limit(1)
  if (!j) return { ok: false, raison: 'introuvable' }
  if (j.enveloppeId !== lien.enveloppeId || j.signataireId !== lien.signataireId) return { ok: false, raison: 'autre_lien' }
  if (!j.utiliseLe) return j.expireLe.getTime() <= maintenant ? { ok: false, raison: 'expire' } : { ok: true, jeton: j, ouverte: false }
  if (!cookie || cookie.id !== j.id) return { ok: false, raison: 'utilise' }
  const [ouverture] = await ex
    .select({ details: evenementsPreuve.details })
    .from(evenementsPreuve)
    .where(and(eq(evenementsPreuve.enveloppeId, j.enveloppeId), eq(evenementsPreuve.type, 'qr_utilise'), sql`${evenementsPreuve.details}->>'jetonDessin' = ${j.id}`))
    .orderBy(sql`${evenementsPreuve.n} asc`)
    .limit(1)
  const attendu = typeof ouverture?.details?.session === 'string' ? ouverture.details.session : ''
  if (!attendu || !egal(attendu, hacherCode(cookie.secret))) return { ok: false, raison: 'utilise' }
  if (j.expireLe.getTime() <= maintenant) return { ok: false, raison: 'expire' }
  return { ok: true, jeton: j, ouverte: true }
}

/** Saisie au clavier (mention, nom, qualité, texte, case) déposée depuis le téléphone : « champs_remplis » (origine téléphone). */
export async function deposerSaisie(
  ex: Executeur,
  d: { enveloppeId: string; signataireId: string; champ: string; type: string; libelle: string; valeur: string; contexte: Contexte; jetonDessinId: string },
  maintenant = Date.now(),
): Promise<void> {
  await journaliser(
    ex,
    d.enveloppeId,
    { type: 'champs_remplis', signataireId: d.signataireId, origine: 'telephone', contexte: d.contexte, details: { nombre: 1, types: d.libelle, champ: d.champ, type: d.type, valeur: d.valeur, jetonDessin: d.jetonDessinId } },
    maintenant,
  )
}

export type DepotTelephone = { n: number; champ: string; type: string; sha?: string; valeur?: string }

/** Dépôts faits par le téléphone pour un jeton donné, après l'événement n° `depuis` (sondage de l'ordinateur). */
export async function depotsDuJeton(ex: Executeur, enveloppeId: string, jetonDessinId: string, depuis = 0): Promise<DepotTelephone[]> {
  const lignes = await ex
    .select({ n: evenementsPreuve.n, type: evenementsPreuve.type, details: evenementsPreuve.details })
    .from(evenementsPreuve)
    .where(
      and(
        eq(evenementsPreuve.enveloppeId, enveloppeId),
        sql`${evenementsPreuve.type} in ('dessin_valide', 'champs_remplis')`,
        sql`${evenementsPreuve.details}->>'jetonDessin' = ${jetonDessinId}`,
        sql`${evenementsPreuve.n} > ${depuis}`,
      ),
    )
    .orderBy(sql`${evenementsPreuve.n} asc`)
  const out: DepotTelephone[] = []
  for (const l of lignes) {
    const d = (l.details ?? {}) as Record<string, unknown>
    if (typeof d.champ !== 'string') continue
    const type = typeof d.type === 'string' ? d.type : ''
    if (l.type === 'dessin_valide' && typeof d.sha === 'string') out.push({ n: l.n, champ: d.champ, type, sha: d.sha })
    else if (l.type === 'champs_remplis' && typeof d.valeur === 'string') out.push({ n: l.n, champ: d.champ, type, valeur: d.valeur })
  }
  return out
}
