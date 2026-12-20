/**
 * Routes /api/signature/* : hôte, Zod, limites de débit, cookie de session — avec le moteur de signature
 * (src/signature/serveur) et les limites remplacés par des doublures (aucune base).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChampSignature } from '@/signature/contrat'

vi.mock('server-only', () => ({}))

/**
 * Doublure de la base pour lireEnveloppeParJeton (http.ts) : chaîne select().from(table).where().limit() qui répond
 * selon la table interrogée (enveloppes → l'enveloppe du test, elements → le document, fichiers → les pages).
 */
const enveloppe = vi.hoisted(() => ({ valeur: null as Record<string, unknown> | null }))
vi.mock('@/branchements/base', async () => {
  const { elements, enveloppes, fichiers } = await import('@/schema')
  const db = () => {
    let table: unknown = null
    const reponse = (): unknown[] => {
      if (table === enveloppes) return enveloppe.valeur ? [enveloppe.valeur] : []
      if (table === elements) return [{ data: { title: 'Devis installation', ref: 'DV-2026-001' } }]
      if (table === fichiers) return [{ pages: 2 }]
      return []
    }
    const chaine: Record<string, unknown> = {
      select: () => chaine,
      from: (t: unknown) => ((table = t), chaine),
      where: () => chaine,
      limit: () => chaine,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(reponse()).then(res, rej),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(chaine),
    }
    return chaine
  }
  return { db }
})
vi.mock('@/branchements/env', () => ({
  env: () => ({ ESPACE_URL: 'http://espace.localhost:3105', CRM_URL: 'http://crm.localhost:3105', STORAGE_DIR: './storage', NODE_ENV: 'test' }),
}))
vi.mock('@/branchements/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/branchements/http')>()),
  ipRequete: (req: Request) => req.headers.get('x-real-ip') ?? 'inconnue',
}))
vi.mock('@/branchements/acces', () => ({ exigerSessionAdmin: vi.fn(async () => ({ ok: false, reponse: new Response(null, { status: 401 }) })) }))

const limites = vi.hoisted(() => ({
  verifierLimite: vi.fn(async () => ({ autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte: 1, fenetreDebut: new Date(), bloqueJusqua: null as Date | null } })),
  enregistrerEchec: vi.fn(async () => ({ autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte: 1, fenetreDebut: new Date(), bloqueJusqua: null as Date | null } })),
  lireBlocage: vi.fn(async () => 0),
  reinitialiserLimite: vi.fn(async () => {}),
}))
vi.mock('@/branchements/limite-debit', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/branchements/limite-debit')>()), ...limites }))

const champs: ChampSignature[] = [
  { id: 's1', type: 'signature', page: 1, x: 48, y: 85, w: 30, h: 8 },
  { id: 'm1', type: 'mention', page: 1, x: 48, y: 70, w: 30, h: 4 },
]
const SESSION = vi.hoisted(() => 'S'.repeat(43))
const ctx = { ip: '203.0.113.5', userAgent: undefined }

/** Cosignataires (lignes `signataires`) ajoutés au signataire virtuel du test ; vide = enveloppe à un seul signataire. */
const cosignataires = vi.hoisted(() => ({ valeur: [] as Record<string, unknown>[] }))
/** Doublure du moteur (API de src/signature/serveur) : lireParJetonSignataire est calculée depuis l'enveloppe du test (signataire virtuel). */
const serveur = vi.hoisted(() => {
  const ACTIFS = ['envoyee', 'ouverte', 'code_envoye', 'partiellement_signee']
  const virtuel = (e: Record<string, unknown>) => ({
    id: '',
    enveloppeId: e.id,
    type: 'particulier',
    prenom: '',
    nom: e.signataireNom,
    societe: null,
    fonction: null,
    role: null,
    email: e.signataireEmail,
    telephone: null,
    qualite: null,
    ordre: null,
    obligatoire: true,
    statut: e.statut === 'signee' ? 'signe' : e.statut === 'refusee' ? 'refuse' : e.ouvertLe ? 'ouvert' : 'en_attente',
    lectureCompleteLe: e.lectureCompleteLe,
    ouvertLe: e.ouvertLe,
  })
  return {
    lireParJetonSignataire: vi.fn(async (): Promise<Record<string, unknown>> => {
      const e = enveloppe.valeur
      if (!e) return { ok: false, raison: 'introuvable' }
      const signataire = virtuel(e)
      const signataires = [signataire, ...cosignataires.valeur]
      const statut = String(e.statut)
      if (statut === 'expiree' || (ACTIFS.includes(statut) && (e.expireLe as Date).getTime() <= Date.now())) return { ok: false, raison: 'expiree', statut, enveloppe: e, signataire, signataires }
      if (!ACTIFS.includes(statut)) return { ok: false, raison: 'terminee', statut, enveloppe: e, signataire, signataires }
      return { ok: true, enveloppe: e, signataire, signataires, champs: e.champs }
    }),
    ouvrirSignataire: vi.fn(async () => {}),
    lectureCompleteSignataire: vi.fn(async () => {}),
    creerCodeSignataire: vi.fn(async () => ({ code: '123456', expireLe: new Date(Date.now() + 600_000) })),
    verifierCodeSignataire: vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true, sessionJeton: 'S'.repeat(43), expireLe: new Date(Date.now() + 900_000), essais: 1 })),
    verifierSessionSignataire: vi.fn(async () => true),
    signerSignataire: vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true, enveloppeId: 'env-1', signataireId: '', finalise: true, preuve: { id: 'PRV-2026-ABC' }, fichierSigneSha: 'b'.repeat(64), suivants: [] })),
    refuserSignataire: vi.fn(async () => true),
    versSignataire: (l: Record<string, unknown>) => ({ id: l.id, type: l.type, prenom: l.prenom, nom: l.nom, email: l.email, obligatoire: l.obligatoire, statut: l.statut }),
    journaliser: vi.fn(async () => ({})),
    analyserUserAgent: () => ({ appareil: 'Ordinateur', os: '', navigateur: '' }),
    verifierPdf: vi.fn(async () => ({ signeParMarque: false, integre: false, details: ['Aucune signature électronique trouvée dans ce PDF.'] })),
    hacherJeton: (j: string) => `hash:${j}`,
    mettreEnFileEmail: vi.fn(async () => 'a1'),
    ClesAbsentes: class ClesAbsentes extends Error {},
    FichierAbsent: class FichierAbsent extends Error {},
    CertificatSignataireInutilisable: class CertificatSignataireInutilisable extends Error {},
  }
})
vi.mock('@/signature/serveur', () => serveur)
vi.mock('@/signature/serveur/integrite', () => ({ autoritesConnues: vi.fn(async () => []) }))
/** QR / dessin : module réel, sauf la recherche de l'appareil du dessin (journal en base). */
vi.mock('@/signature/serveur/qr', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/signature/serveur/qr')>()), origineDessin: vi.fn(async () => null) }))
vi.mock('@/branchements/impression', () => ({ NavigateurAbsent: class NavigateurAbsent extends Error {} }))
vi.mock('@/branchements/moteur-crm', () => ({ prendreVerrouSync: vi.fn(async () => {}) }))

/** E-mail du code : doublure dans http.ts (le reste de http.ts est réel, la base est la doublure ci-dessus). */
const http = vi.hoisted(() => ({ envoyerCodeParEmail: vi.fn(async () => 'a1') }))
vi.mock('@/signature/serveur/http', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/signature/serveur/http')>()), ...http }))

const JETON = 'j'.repeat(43)
const ESPACE = 'http://espace.localhost:3105'
const params = (jeton = JETON) => Promise.resolve({ jeton })
const requete = (chemin: string, options: { hote?: string; corps?: unknown; brut?: BodyInit; cookie?: string; methode?: string; type?: string } = {}) =>
  new Request(`http://x/api/signature/${chemin}`, {
    method: options.methode ?? 'POST',
    headers: {
      host: options.hote ?? 'espace.localhost:3105',
      origin: options.hote?.startsWith('crm') ? 'http://crm.localhost:3105' : ESPACE,
      'content-type': options.type ?? 'application/json',
      'x-real-ip': '203.0.113.5',
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    body: options.brut ?? (options.corps !== undefined ? JSON.stringify(options.corps) : undefined),
  })

function enveloppeActive(extra: Record<string, unknown> = {}) {
  return {
    id: 'env-1',
    statut: 'ouverte',
    expireLe: new Date(Date.now() + 86_400_000),
    titre: 'Devis installation',
    ref: 'DV-2026-001',
    pages: 2,
    champs,
    signataireNom: 'Marie Durand',
    signataireEmail: 'marie@exemple.fr',
    message: 'Bonjour',
    compteId: 'c1',
    fichierOrigSha: 'a'.repeat(64),
    fichierSigneSha: null,
    lectureCompleteLe: null,
    ouvertLe: null,
    ...extra,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  enveloppe.valeur = enveloppeActive()
  cosignataires.valeur = []
})

describe('ouvrir', () => {
  it('404 hors de l’hôte espace, 404 jeton mal formé ou inconnu, 410 lien inactif', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/ouvrir/route')
    expect((await POST(requete(`${JETON}/ouvrir`, { hote: 'crm.localhost:3105' }), { params: params() })).status).toBe(404)
    expect((await POST(requete('x/ouvrir'), { params: params('x') })).status).toBe(404)
    enveloppe.valeur = null
    expect((await POST(requete(`${JETON}/ouvrir`), { params: params() })).status).toBe(404)
    enveloppe.valeur = enveloppeActive({ expireLe: new Date(Date.now() - 1000) })
    const r = await POST(requete(`${JETON}/ouvrir`), { params: params() })
    expect(r.status).toBe(410)
    expect((await r.json()).erreur).toBe('lien_expire')
    expect(serveur.ouvrirSignataire).not.toHaveBeenCalled()
  })

  it('renvoie le document (e-mail masqué) et marque l’ouverture avec le contexte', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/ouvrir/route')
    const r = await POST(requete(`${JETON}/ouvrir`), { params: params() })
    expect(r.status).toBe(200)
    const j = await r.json()
    expect(j.document.titre).toBe('Devis installation')
    expect(j.document.champs).toHaveLength(2)
    expect(j.signataire.email).toBe('m…e@exemple.fr')
    expect(j.signataire.nom).toBe('Marie Durand')
    expect(j.autresRestants).toBe(0)
    expect(serveur.ouvrirSignataire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'env-1' }), expect.objectContaining({ id: '', email: 'marie@exemple.fr' }), ctx)
    expect(limites.verifierLimite).toHaveBeenCalledWith('signature:203.0.113.5', expect.objectContaining({ max: 120 }))
  })

  it('429 quand la limite par IP est atteinte', async () => {
    limites.verifierLimite.mockResolvedValueOnce({ autorise: false, reessayerDansSec: 90, nouveauBlocage: true, etat: { compte: 121, fenetreDebut: new Date(), bloqueJusqua: new Date() } })
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/ouvrir/route')
    const r = await POST(requete(`${JETON}/ouvrir`), { params: params() })
    expect(r.status).toBe(429)
    expect(r.headers.get('Retry-After')).toBe('90')
  })
})

describe('lecture', () => {
  it('marque la lecture complète une seule fois', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/lecture/route')
    expect((await POST(requete(`${JETON}/lecture`), { params: params() })).status).toBe(200)
    expect(serveur.lectureCompleteSignataire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'env-1' }), expect.objectContaining({ id: '' }), ctx)
    enveloppe.valeur = enveloppeActive({ lectureCompleteLe: new Date() })
    expect((await POST(requete(`${JETON}/lecture`), { params: params() })).status).toBe(200)
    expect(serveur.lectureCompleteSignataire).toHaveBeenCalledTimes(1)
  })
})

describe('code', () => {
  it('exige la lecture complète, limite 5 envois / h par enveloppe, crée le code et l’envoie par e-mail sans le divulguer', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/code/route')
    expect((await POST(requete(`${JETON}/code`), { params: params() })).status).toBe(409)
    enveloppe.valeur = enveloppeActive({ lectureCompleteLe: new Date() })
    const r = await POST(requete(`${JETON}/code`), { params: params() })
    expect(r.status).toBe(200)
    expect(limites.verifierLimite).toHaveBeenCalledWith('signature-envoi-code:env-1', expect.objectContaining({ max: 5, fenetreSec: 3600 }))
    expect(serveur.creerCodeSignataire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'env-1' }), expect.objectContaining({ id: '' }), ctx)
    expect(http.envoyerCodeParEmail).toHaveBeenCalledWith(expect.objectContaining({ id: 'env-1' }), 'marie@exemple.fr', '123456')
    const j = await r.json()
    expect(j.destinataire).toBe('m…e@exemple.fr')
    expect(JSON.stringify(j)).not.toContain('123456')
    limites.verifierLimite.mockResolvedValueOnce({ autorise: true, reessayerDansSec: 0, nouveauBlocage: false, etat: { compte: 1, fenetreDebut: new Date(), bloqueJusqua: null as Date | null } })
    limites.verifierLimite.mockResolvedValueOnce({ autorise: false, reessayerDansSec: 1800, nouveauBlocage: true, etat: { compte: 6, fenetreDebut: new Date(), bloqueJusqua: new Date() } })
    expect((await POST(requete(`${JETON}/code`), { params: params() })).status).toBe(429)
    expect(serveur.creerCodeSignataire).toHaveBeenCalledTimes(1)
  })
})

describe('verifier', () => {
  it('Zod : code à 6 chiffres', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/verifier/route')
    const r = await POST(requete(`${JETON}/verifier`, { corps: { code: '12' } }), { params: params() })
    expect(r.status).toBe(400)
    expect((await r.json()).message).toBe('Saisissez les 6 chiffres du code.')
    expect((await POST(requete(`${JETON}/verifier`, { brut: '{pas du json' }), { params: params() })).status).toBe(400)
  })

  it('code faux : 401 avec essais restants, puis 429 une fois bloqué (moteur ou garde-fou)', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/verifier/route')
    serveur.verifierCodeSignataire.mockResolvedValueOnce({ ok: false, raison: 'incorrect', essaisRestants: 4 })
    const r = await POST(requete(`${JETON}/verifier`, { corps: { code: '000000' } }), { params: params() })
    expect(r.status).toBe(401)
    expect((await r.json()).essaisRestants).toBe(4)
    expect(serveur.verifierCodeSignataire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'env-1' }), expect.objectContaining({ id: '' }), '000000', ctx)
    expect(limites.enregistrerEchec).toHaveBeenCalledWith('signature-code:env-1', expect.objectContaining({ max: 5 }))
    serveur.verifierCodeSignataire.mockResolvedValueOnce({ ok: false, raison: 'bloque', essaisRestants: 0 })
    limites.enregistrerEchec.mockResolvedValueOnce({ autorise: false, reessayerDansSec: 900, nouveauBlocage: true, etat: { compte: 5, fenetreDebut: new Date(), bloqueJusqua: new Date() } })
    expect((await POST(requete(`${JETON}/verifier`, { corps: { code: '000000' } }), { params: params() })).status).toBe(429)
    limites.lireBlocage.mockResolvedValueOnce(600)
    const bloque = await POST(requete(`${JETON}/verifier`, { corps: { code: '123456' } }), { params: params() })
    expect(bloque.status).toBe(429)
    expect(serveur.verifierCodeSignataire).toHaveBeenCalledTimes(2)
  })

  it('code absent → 409, expiré → 410 ; bon code → cookie HttpOnly (jeton de session du moteur) limité à l’enveloppe', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/verifier/route')
    serveur.verifierCodeSignataire.mockResolvedValueOnce({ ok: false, raison: 'absent', essaisRestants: 5 })
    expect((await POST(requete(`${JETON}/verifier`, { corps: { code: '123456' } }), { params: params() })).status).toBe(409)
    serveur.verifierCodeSignataire.mockResolvedValueOnce({ ok: false, raison: 'expire', essaisRestants: 4 })
    expect((await POST(requete(`${JETON}/verifier`, { corps: { code: '123456' } }), { params: params() })).status).toBe(410)
    const r = await POST(requete(`${JETON}/verifier`, { corps: { code: '123456' } }), { params: params() })
    expect(r.status).toBe(200)
    const cookie = r.headers.get('set-cookie') ?? ''
    expect(cookie).toContain(`signature_session=${SESSION}`)
    expect(cookie).toContain(`Path=/api/signature/${JETON}/`)
    expect(cookie).toContain('HttpOnly')
    expect(limites.enregistrerEchec).not.toHaveBeenCalled()
  })
})

describe('signer', () => {
  const png = `data:image/png;base64,${'iVBORw0KGgo'.repeat(4) + '='}`
  const corps = { champs: [{ id: 's1', valeur: png }, { id: 'm1', valeur: 'Bon pour accord' }], consentement: true }
  const cookie = `signature_session=${SESSION}`

  it('exige la session de signature, le consentement et tous les champs, puis scelle par le moteur', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/signer/route')
    expect((await POST(requete(`${JETON}/signer`, { corps }), { params: params() })).status).toBe(401)
    expect((await POST(requete(`${JETON}/signer`, { corps: { ...corps, consentement: false }, cookie }), { params: params() })).status).toBe(400)
    const incomplet = await POST(requete(`${JETON}/signer`, { corps: { champs: [{ id: 's1', valeur: png }], consentement: true }, cookie }), { params: params() })
    expect(incomplet.status).toBe(400)
    expect((await incomplet.json()).manquants).toEqual(['m1'])
    expect(serveur.signerSignataire).not.toHaveBeenCalled()
    const r = await POST(requete(`${JETON}/signer`, { corps, cookie }), { params: params() })
    expect(r.status).toBe(200)
    const corpsReponse = await r.json()
    expect(corpsReponse.telecharger).toBe(`/api/signature/${JETON}/signe`)
    expect(corpsReponse.finalise).toBe(true)
    expect(serveur.signerSignataire).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.objectContaining({
        enveloppeId: 'env-1',
        signataireId: '',
        consentement: true,
        sessionJeton: SESSION,
        contexte: ctx,
        origine: 'ordinateur',
        champs: expect.arrayContaining([{ id: 's1', valeur: png }, { id: 'm1', valeur: 'Bon pour accord' }]),
      }),
      expect.objectContaining({ espaceUrl: 'http://espace.localhost:3105' }),
    )
    // Un nom tapé à la place du dessin est refusé (dessin obligatoire).
    const tape = await POST(requete(`${JETON}/signer`, { corps: { champs: [{ id: 's1', valeur: 'Jean Test' }, { id: 'm1', valeur: 'Bon pour accord' }], consentement: true }, cookie }), { params: params() })
    expect(tape.status).toBe(400)
    expect((await tape.json()).manquants).toEqual(['s1'])
  })

  it('plusieurs signataires : d’autres signatures attendues → « finalise: false », restants', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/signer/route')
    cosignataires.valeur = [
      { id: 'sg-2', obligatoire: true, statut: 'en_attente', email: 'p@exemple.fr' },
      { id: 'sg-3', obligatoire: true, statut: 'ouvert', email: 'q@exemple.fr' },
      { id: 'sg-4', obligatoire: false, statut: 'en_attente', email: 'r@exemple.fr' },
    ]
    serveur.signerSignataire.mockResolvedValueOnce({ ok: true, enveloppeId: 'env-1', signataireId: '', finalise: false, suivants: [] })
    const r = await POST(requete(`${JETON}/signer`, { corps, cookie }), { params: params() })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, finalise: false, restants: 2 })
  })

  it('session refusée par le moteur → 401 ; état impossible → 409 ; clés absentes → 503 (jamais « ok » sans scellement)', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/signer/route')
    serveur.signerSignataire.mockResolvedValueOnce({ ok: false, raison: 'session', message: 'Session expirée.' })
    expect((await POST(requete(`${JETON}/signer`, { corps, cookie }), { params: params() })).status).toBe(401)
    serveur.signerSignataire.mockResolvedValueOnce({ ok: false, raison: 'etat', message: 'Déjà signé.' })
    expect((await POST(requete(`${JETON}/signer`, { corps, cookie }), { params: params() })).status).toBe(409)
    serveur.signerSignataire.mockRejectedValueOnce(new serveur.ClesAbsentes('Aucune clé.'))
    const r = await POST(requete(`${JETON}/signer`, { corps, cookie }), { params: params() })
    expect(r.status).toBe(503)
    expect((await r.json()).erreur).toBe('signature_indisponible')
  })
})

describe('refuser, document, signe', () => {
  it('refuser : motif de la liste obligatoire, commentaire ≤ 500 (exigé pour « Autre motif »), puis refus par le serveur', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/[jeton]/refuser/route')
    expect((await POST(requete(`${JETON}/refuser`, { corps: {} }), { params: params() })).status).toBe(400)
    expect((await POST(requete(`${JETON}/refuser`, { corps: { motif: 'Je ne veux pas' } }), { params: params() })).status).toBe(400)
    expect((await POST(requete(`${JETON}/refuser`, { corps: { motif: 'Montant incorrect', commentaire: 'x'.repeat(501) } }), { params: params() })).status).toBe(400)
    expect((await POST(requete(`${JETON}/refuser`, { corps: { motif: 'Autre motif' } }), { params: params() })).status).toBe(400)
    expect(serveur.refuserSignataire).not.toHaveBeenCalled()
    expect((await POST(requete(`${JETON}/refuser`, { corps: { motif: 'Montant incorrect', commentaire: '  Total TTC faux  ' } }), { params: params() })).status).toBe(200)
    expect(serveur.refuserSignataire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'env-1' }), expect.objectContaining({ id: '', email: 'marie@exemple.fr' }), ctx, { motif: 'Montant incorrect', commentaire: 'Total TTC faux' })
    serveur.refuserSignataire.mockResolvedValueOnce(false)
    expect((await POST(requete(`${JETON}/refuser`, { corps: { motif: 'Document incorrect' } }), { params: params() })).status).toBe(409)
  })

  it('document : 410 quand l’enveloppe n’est plus active ; signe : 409 tant que non signé', async () => {
    const { GET: doc } = await import('./../../exemples/next/app/api/signature/[jeton]/document/route')
    const { GET: signe } = await import('./../../exemples/next/app/api/signature/[jeton]/signe/route')
    enveloppe.valeur = enveloppeActive({ statut: 'signee', fichierSigneSha: null })
    expect((await doc(requete(`${JETON}/document`, { methode: 'GET' }), { params: params() })).status).toBe(410)
    expect((await signe(requete(`${JETON}/signe`, { methode: 'GET' }), { params: params() })).status).toBe(409)
    enveloppe.valeur = enveloppeActive()
    expect((await signe(requete(`${JETON}/signe`, { methode: 'GET' }), { params: params() })).status).toBe(409)
    expect((await signe(requete(`${JETON}/signe`, { methode: 'GET', hote: 'crm.localhost:3105' }), { params: params() })).status).toBe(404)
  })
})

describe('verifier-pdf', () => {
  it('hôte crm sans session → 401 ; espace : limite par IP, PDF obligatoire, verdict du moteur (jamais intègre sans contrôle)', async () => {
    const { POST } = await import('./../../exemples/next/app/api/signature/verifier-pdf/route')
    expect((await POST(requete('verifier-pdf', { hote: 'crm.localhost:3105', brut: '%PDF-1.4', type: 'application/pdf' }))).status).toBe(401)
    expect((await POST(requete('verifier-pdf', { hote: 'autre.localhost', brut: '%PDF-1.4', type: 'application/pdf' }))).status).toBe(404)
    expect((await POST(requete('verifier-pdf', { brut: 'pas un pdf', type: 'application/pdf' }))).status).toBe(400)
    const r = await POST(requete('verifier-pdf', { brut: '%PDF-1.4 contenu', type: 'application/pdf' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ signeParMarque: false, integre: false })
    expect(serveur.verifierPdf).toHaveBeenCalledTimes(1)
    expect(serveur.verifierPdf).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ base: expect.anything() }))
    expect(limites.verifierLimite).toHaveBeenCalledWith('signature-verifier-pdf:203.0.113.5', expect.objectContaining({ max: 20 }))
  })
})
