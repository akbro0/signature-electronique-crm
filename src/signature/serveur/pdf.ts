/**
 * Manipulation des PDF (pdf-lib) : incrustation des champs remplis (positions en % de la page), fusion de la page
 * « Certificat de signature », puis scellement PAdES (@signpdf : emplacement de signature pdf-lib, signataire PKCS#12).
 */
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import { P12Signer } from '@signpdf/signer-p12'
import { SignPdf } from '@signpdf/signpdf'
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import type { ChampSignature } from '@/signature/contrat'
import type { Cles } from '@/signature/serveur/cles'
import { MARQUE } from '@/marque'

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
export const RAISON_SCELLEMENT = `Signature électronique ${MARQUE.nomSign}`
const TAILLE_SIGNATURE = 12_288 // octets réservés au CMS (certificat 3072 bits + autorité)
const ENCRE = rgb(0.04, 0.09, 0.16) // #1F2937, nuit de la charte
const MENTION_DEFAUT = 'Bon pour accord'

export class PdfIllisible extends Error {
  constructor(cause: unknown) {
    super(`PDF illisible ou protégé : ${cause instanceof Error ? cause.message.split('\n')[0] : String(cause)}`)
    this.name = 'PdfIllisible'
  }
}

async function charger(octets: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(octets, { updateMetadata: false })
  } catch (e) {
    throw new PdfIllisible(e)
  }
}

/** Texte encodable par la police standard (WinAnsi) : les caractères hors jeu deviennent « ? ». */
function encodable(font: PDFFont, texte: string): string {
  return Array.from(texte)
    .map((c) => {
      try {
        font.encodeText(c)
        return c
      } catch {
        return '?'
      }
    })
    .join('')
}

function dessinerTexte(page: PDFPage, font: PDFFont, texte: string, x: number, y: number, w: number, h: number): void {
  const t = encodable(font, texte)
  let taille = Math.min(h * 0.65, 14)
  while (taille > 5 && font.widthOfTextAtSize(t, taille) > w - 4) taille -= 0.5
  page.drawText(t, { x: x + 2, y: y + (h - taille * 0.75) / 2, size: taille, font, color: ENCRE })
}

async function imageDepuisDataUrl(doc: PDFDocument, valeur: string): Promise<PDFImage | null> {
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(valeur.trim())
  if (!m) return null
  const octets = Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64')
  try {
    return m[1] === 'png' ? await doc.embedPng(octets) : await doc.embedJpg(octets)
  } catch {
    return null
  }
}

export type ValeursParDefaut = { nomSignataire: string; dateTexte: string }

/**
 * Incruste les champs remplis : image (signature, paraphe), texte (nom, date, mention, texte), case (☑).
 * x, y, w, h en % de la page (origine en haut à gauche, comme l'éditeur de champs du CRM). Page 1-based ; hors limites : ignoré.
 */
export async function incrusterChamps(octets: Uint8Array, champs: ChampSignature[], defauts: ValeursParDefaut): Promise<Uint8Array> {
  const doc = await charger(octets)
  const pages = doc.getPages()
  const helvetica = await doc.embedFont(StandardFonts.Helvetica)
  const zapf = await doc.embedFont(StandardFonts.ZapfDingbats)
  for (const c of champs) {
    const page = pages[c.page - 1]
    if (!page) continue
    const { width, height } = page.getSize()
    const w = (Math.max(0, Math.min(100, c.w)) / 100) * width
    const h = (Math.max(0, Math.min(100, c.h)) / 100) * height
    const x = (Math.max(0, Math.min(100, c.x)) / 100) * width
    const y = height - (Math.max(0, Math.min(100, c.y)) / 100) * height - h
    const valeur = (c.valeur ?? '').trim()
    switch (c.type) {
      case 'signature':
      case 'paraphe': {
        const img = valeur ? await imageDepuisDataUrl(doc, valeur) : null
        if (!img) continue
        const r = Math.min(w / img.width, h / img.height)
        const iw = img.width * r
        const ih = img.height * r
        page.drawImage(img, { x: x + (w - iw) / 2, y: y + (h - ih) / 2, width: iw, height: ih })
        break
      }
      case 'case': {
        const cote = Math.min(w, h)
        page.drawRectangle({ x, y: y + (h - cote) / 2, width: cote, height: cote, borderColor: ENCRE, borderWidth: 1 })
        if (valeur === 'oui') page.drawText('✔', { x: x + cote * 0.15, y: y + (h - cote) / 2 + cote * 0.18, size: cote * 0.75, font: zapf, color: ENCRE })
        break
      }
      default: {
        const texte = valeur || (c.type === 'nom' ? defauts.nomSignataire : c.type === 'date' ? defauts.dateTexte : c.type === 'mention' ? MENTION_DEFAUT : '')
        if (texte) dessinerTexte(page, helvetica, texte, x, y, w, h)
      }
    }
  }
  return doc.save({ useObjectStreams: false })
}

/** Ajoute toutes les pages de `supplement` à la fin de `base`. */
export async function fusionner(base: Uint8Array, supplement: Uint8Array): Promise<Uint8Array> {
  const doc = await charger(base)
  const ajout = await charger(supplement)
  const pages = await doc.copyPages(ajout, ajout.getPageIndices())
  for (const p of pages) doc.addPage(p)
  return doc.save({ useObjectStreams: false })
}

export async function compterPages(octets: Uint8Array): Promise<number> {
  return (await charger(octets)).getPageCount()
}

export type ParametresScellement = { signingTime: Date; nom: string; contact: string; lieu: string; raison?: string }

/** Scellement PAdES (CMS détaché, adbe.pkcs7.detached, SHA-256) avec le PKCS#12 de l'outil ; horodatage = horloge serveur. */
export async function scellerPades(octets: Uint8Array, cles: Pick<Cles, 'p12' | 'motDePasse'>, p: ParametresScellement): Promise<Buffer> {
  const doc = await charger(octets)
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: p.raison ?? RAISON_SCELLEMENT,
    contactInfo: p.contact,
    name: p.nom,
    location: p.lieu,
    signingTime: p.signingTime,
    signatureLength: TAILLE_SIGNATURE,
    appName: MARQUE.nomSign, // ✏️ MARQUE.nomSign (src/marque.ts)
  })
  const avecEmplacement = Buffer.from(await doc.save({ useObjectStreams: false }))
  const signataire = new P12Signer(cles.p12, { passphrase: cles.motDePasse })
  return new SignPdf().sign(avecEmplacement, signataire, p.signingTime)
}
