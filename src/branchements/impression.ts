/**
 * 🔌 À BRANCHER — impression HTML → PDF (A4) des pages ajoutées par le module : « Certificat de signature » (ajouté à la
 * fin du PDF signé) et « Certificat de preuve ». Implémentation de référence : Chromium sans interface piloté par
 * Playwright (`npx playwright install --only-shell chromium` ; variable PLAYWRIGHT_BROWSERS_PATH si besoin).
 * La page est servie EN INTERNE (aucun serveur HTTP, aucun accès au réseau) : seuls la page elle-même et les fichiers
 * stockés (/api/files/<sha256>, ex. image d'une signature dessinée) sont servis, tout le reste est bloqué.
 * Les pages imprimées n'ont que des styles en ligne (src/signature/serveur/certificat.ts) : aucune feuille externe.
 * Vous pouvez remplacer Chromium par votre propre moteur PDF : il suffit de respecter le type `Imprimeur`
 * (src/signature/serveur/types.ts).
 */
import type { Browser } from 'playwright'

const ORIGINE = 'http://impression.signature.interne'
const DELAI_MS = 30_000

/** Marges d'impression A4. */
export const MARGES_PDF = { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' } as const

export type FichierLu = { type: string; octets: Buffer }
/** Lecture d'un fichier stocké (/api/files/<sha>?v=…), sans HTTP ; null s'il n'existe pas. */
export type Resolveur = (sha256: string, version: 'orig' | 'display' | 'thumb') => Promise<FichierLu | null>

export class NavigateurAbsent extends Error {
  constructor(cause: unknown) {
    const chemin = process.env.PLAYWRIGHT_BROWSERS_PATH || '(emplacement par défaut de Playwright)'
    super(
      `navigateur Chromium indisponible (PLAYWRIGHT_BROWSERS_PATH=${chemin}) : ` +
        `installer avec « PLAYWRIGHT_BROWSERS_PATH=${chemin} npx playwright install --only-shell chromium »` +
        (cause instanceof Error ? ` — ${cause.message.split('\n')[0]}` : ''),
    )
    this.name = 'NavigateurAbsent'
  }
}

/** Feuille d'impression : A4, fond blanc, couleurs imprimées. */
const STYLE_IMPRESSION = [
  `@page{size:A4;margin:${MARGES_PDF.top} ${MARGES_PDF.right} ${MARGES_PDF.bottom} ${MARGES_PDF.left}}`,
  'html,body{margin:0;padding:0;background:#fff}',
  '*{box-shadow:none!important;print-color-adjust:exact;-webkit-print-color-adjust:exact}',
  'table,tr,img{break-inside:avoid}',
].join('\n')

/** Document complet : la feuille (HTML à styles en ligne) sur une page A4. */
export async function documentPdf(feuille: string, titre: string): Promise<string> {
  const echappe = titre.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${echappe}</title><style>${STYLE_IMPRESSION}</style></head><body>${feuille}</body></html>`
}

/** Ressource demandée par la page : uniquement la page et les fichiers stockés, tout le reste est refusé. */
async function ressource(url: URL, html: string, resoudre: Resolveur): Promise<FichierLu | null> {
  if (url.origin !== ORIGINE) return null
  const p = decodeURIComponent(url.pathname)
  if (p === '/page') return { type: 'text/html; charset=utf-8', octets: Buffer.from(html, 'utf8') }
  const m = /^\/api\/files\/([0-9a-f]{64})$/.exec(p)
  if (m) {
    const v = url.searchParams.get('v')
    return resoudre(m[1]!, v === 'display' || v === 'thumb' ? v : 'orig')
  }
  return null
}

/** Navigateur ouvert à la demande (un par tâche), refermé par `fermer`. */
export class Imprimante {
  private navigateur: Browser | null = null

  private async ouvrir(): Promise<Browser> {
    if (this.navigateur) return this.navigateur
    const { chromium } = await import('playwright')
    try {
      this.navigateur = await chromium.launch({ headless: true, timeout: DELAI_MS })
    } catch (e) {
      throw new NavigateurAbsent(e)
    }
    return this.navigateur
  }

  /** PDF A4 du document `html` (voir documentPdf), numéro de page en pied de page. */
  async imprimer(html: string, resoudre: Resolveur): Promise<Buffer> {
    const navigateur = await this.ouvrir()
    const contexte = await navigateur.newContext({ locale: 'fr-FR', serviceWorkers: 'block' })
    try {
      const page = await contexte.newPage()
      page.setDefaultTimeout(DELAI_MS)
      await page.route('**/*', async (route) => {
        const r = await ressource(new URL(route.request().url()), html, resoudre).catch(() => null)
        if (!r) return route.abort('blockedbyclient')
        return route.fulfill({ status: 200, contentType: r.type, body: r.octets })
      })
      await page.goto(`${ORIGINE}/page`, { waitUntil: 'load' })
      await page.evaluate(async () => {
        await Promise.all(Array.from(document.images).map((i) => (i.complete ? null : i.decode().catch(() => null))))
        await document.fonts.ready
      })
      return await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { ...MARGES_PDF },
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: '<div style="width:100%;font-family:sans-serif;font-size:7pt;color:#888;text-align:right;padding-right:12mm">Page <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      })
    } finally {
      await contexte.close().catch(() => {})
    }
  }

  async fermer(): Promise<void> {
    const n = this.navigateur
    this.navigateur = null
    await n?.close().catch(() => {})
  }
}
