/**
 * Gabarits HTML des e-mails de l'outil de signature (nom : MARQUE.nomSign ; contrat : src/signature/emails-contrat.ts).
 * Compatibles clients mail : tableaux, styles en ligne, 600 px max (fluide en dessous), polices système en repli,
 * aucune image externe (le logo est la pièce jointe inline `cid:` jointe par votre service d'envoi, voir CID_LOGO), aucun script.
 * Vocabulaire : « Signature électronique simple » ; jamais « qualifiée » ; « manuscrite », jamais « au doigt ».
 * Tout texte variable passe par echapper(). La version texte reprend le même contenu.
 */
import type { GabaritSignature, ModeleEmailSignature } from '@/signature/emails-contrat'
import { CID_LOGO, coordonnees, echapper, type Entreprise } from '@/signature/emails/outils'
import { MARQUE } from '@/marque'

const MODELES: readonly ModeleEmailSignature[] = ['a_signer', 'relance', 'code', 'progression_signe', 'progression_attente', 'signature', 'refus', 'ancrage', 'integrite']

const chaine = (v: unknown): v is string => typeof v === 'string'
const txt = (v: unknown) => (chaine(v) ? v.trim() : '')
const listeChaines = (v: unknown): v is string[] => Array.isArray(v) && v.every(chaine)

/** Vérifie qu'une valeur stockée (activities.mail.gabarit, JSON) est un GabaritSignature exploitable. */
export function estGabaritSignature(v: unknown): v is GabaritSignature {
  if (!v || typeof v !== 'object') return false
  const g = v as Record<string, unknown>
  if (!MODELES.includes(g.modele as ModeleEmailSignature)) return false
  const objet = (x: unknown) => x === undefined || (!!x && typeof x === 'object' && !Array.isArray(x))
  if (![g.document, g.bouton, g.progression, g.refus].every(objet)) return false
  const d = g.document as Record<string, unknown> | undefined
  if (d && !chaine(d.titre)) return false
  const b = g.bouton as Record<string, unknown> | undefined
  if (b && (!chaine(b.libelle) || !chaine(b.url))) return false
  const p = g.progression as Record<string, unknown> | undefined
  if (p && (!listeChaines(p.signes) || !listeChaines(p.restants))) return false
  const r = g.refus as Record<string, unknown> | undefined
  if (r && (!chaine(r.signataire) || !chaine(r.motif))) return false
  if (g.details !== undefined && !listeChaines(g.details)) return false
  return true
}

/* ───────────── Charte (couleurs de la page de signature) ───────────── */
const NUIT = '#1F2937'
const CYAN = '#4F46E5'
const BLEU = '#3730A3'
const ROUGE = '#DC2626'
const GLACIER = '#F3F4F6'
const GRIS = '#6B7280'
const TITRES = "Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"
const TEXTE = "Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"
const MONO = "'SFMono-Regular',Menlo,Consolas,'Courier New',monospace"

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
const MENTION = `Signature électronique simple · ${MARQUE.nomSign} — signature électronique au sens des articles 1366 et 1367 du Code civil`
const AUTO = 'Cet e-mail a été envoyé automatiquement.'

/* ───────────── Contenu par modèle (commun HTML / texte) ───────────── */
type Bloc =
  | { t: 'p'; texte: string; fort?: boolean; discret?: boolean }
  | { t: 'message'; auteur: string; texte: string }
  | { t: 'document' }
  | { t: 'bouton' }
  | { t: 'code'; code: string }
  | { t: 'progression' }
  | { t: 'champs'; ton: 'rouge' | 'vert' | 'neutre'; lignes: [string, string][] }
  | { t: 'liste'; ton: 'rouge' | 'neutre'; titre: string; lignes: string[] }

type Contenu = { surtitre: string; titre: string; apercu: string; blocs: Bloc[] }

function contenu(g: GabaritSignature, nomEntreprise: string): Contenu {
  const doc = g.document ? `« ${g.document.titre} »` : 'le document'
  const validite = txt(g.validite)
  const lienPerso: Bloc[] = validite ? [{ t: 'p', texte: `Ce lien personnel est valable ${validite}. Ne le transférez pas : il vous est réservé.`, discret: true }] : []
  const message: Bloc[] = txt(g.message) ? [{ t: 'message', auteur: `Message de ${nomEntreprise}`, texte: g.message!.trim() }] : []
  const vient = txt(g.progression?.vientDeSigner)
  switch (g.modele) {
    case 'a_signer':
      return {
        surtitre: 'Document à signer',
        titre: 'Un document vous attend pour signature',
        apercu: `${nomEntreprise} vous invite à signer ${doc}.`,
        blocs: [
          { t: 'p', texte: `${nomEntreprise} vous invite à lire et signer le document ci-dessous. La signature se fait en ligne, en quelques minutes, depuis votre ordinateur ou votre téléphone.` },
          ...message,
          { t: 'document' },
          { t: 'bouton' },
          ...lienPerso,
        ],
      }
    case 'relance':
      return {
        surtitre: 'Rappel',
        titre: 'Rappel : un document attend votre signature',
        apercu: `Le document ${doc} attend toujours votre signature.`,
        blocs: [
          { t: 'p', texte: `Le document ci-dessous attend toujours votre signature. Vous pouvez le lire et le signer dès maintenant grâce au lien ci-dessous : cela ne prend que quelques minutes.` },
          ...message,
          { t: 'document' },
          { t: 'bouton' },
          ...lienPerso,
        ],
      }
    case 'code':
      return {
        surtitre: 'Code de vérification',
        titre: 'Votre code de signature',
        apercu: `Votre code à usage unique : ${txt(g.code)}`,
        blocs: [
          { t: 'p', texte: `Voici votre code à usage unique pour confirmer votre identité et signer ${doc}.` },
          { t: 'code', code: txt(g.code) },
          { t: 'p', texte: `Ce code est valable ${validite || '10 minutes'}. Ne le communiquez à personne.`, fort: true },
          { t: 'p', texte: 'Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail : aucune signature ne sera enregistrée.', discret: true },
        ],
      }
    case 'progression_signe':
      return {
        surtitre: 'Signature enregistrée',
        titre: 'Signature reçue',
        apercu: `Votre signature de ${doc} a bien été enregistrée.`,
        blocs: [
          { t: 'p', texte: 'Merci, votre signature du document ci-dessous a bien été enregistrée.' },
          { t: 'document' },
          { t: 'progression' },
          { t: 'p', texte: 'Vous recevrez le document signé dès que tous les signataires auront signé.', fort: true },
        ],
      }
    case 'progression_attente':
      return {
        surtitre: 'Signature en cours',
        titre: `${vient || 'Un signataire'} a signé le document`,
        apercu: `${vient || 'Un signataire'} a signé ${doc} : votre signature est attendue.`,
        blocs: [
          { t: 'p', texte: `${vient || 'Un autre signataire'} vient de signer le document ci-dessous. Votre signature est maintenant attendue.` },
          { t: 'document' },
          { t: 'progression' },
          { t: 'bouton' },
          ...lienPerso,
        ],
      }
    case 'signature':
      return {
        surtitre: 'Document signé',
        titre: 'Le document est signé',
        apercu: `Tous les signataires ont signé ${doc}.`,
        blocs: [
          { t: 'p', texte: 'Tous les signataires ont signé le document ci-dessous : la signature est terminée.' },
          { t: 'document' },
          ...(g.progression ? [{ t: 'progression' } as Bloc] : []),
          { t: 'champs', ton: 'vert', lignes: [['Document signé', 'Le document signé est joint à cet e-mail (PDF). Conservez-le précieusement.'], ...(txt(g.preuveId) ? [['Identifiant de preuve', txt(g.preuveId)] as [string, string]] : [])] },
          ...(g.bouton ? [{ t: 'bouton' } as Bloc] : []),
        ],
      }
    case 'refus':
      return {
        surtitre: 'Signature refusée',
        titre: 'Un signataire a refusé de signer',
        apercu: `${txt(g.refus?.signataire) || 'Un signataire'} a refusé de signer ${doc}.`,
        blocs: [
          { t: 'p', texte: `${txt(g.refus?.signataire) || 'Un signataire'} a refusé de signer le document ci-dessous. La signature est interrompue.` },
          {
            t: 'champs',
            ton: 'rouge',
            lignes: [
              ['Signataire', txt(g.refus?.signataire) || '—'],
              ['Motif', txt(g.refus?.motif) || '—'],
              ...(txt(g.refus?.commentaire) ? [['Commentaire', txt(g.refus?.commentaire)] as [string, string]] : []),
            ],
          },
          { t: 'document' },
          ...(g.bouton ? [{ t: 'bouton' } as Bloc] : []),
        ],
      }
    case 'ancrage':
      return {
        surtitre: 'Journal de preuve',
        titre: 'Récapitulatif des ancrages du journal',
        // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
        apercu: `Récapitulatif des ancrages quotidiens du journal de preuve ${MARQUE.nomSign}.`,
        blocs: [
          { t: 'p', texte: `Voici le récapitulatif des ancrages quotidiens du journal de preuve ${MARQUE.nomSign} sur la période écoulée.` },
          { t: 'liste', ton: 'neutre', titre: 'Date · entrées · tête du journal', lignes: g.details ?? [] },
          { t: 'p', texte: 'Les fichiers d’ancrage scellés sont joints et rangés dans la Documentation du CRM. Conservez cet e-mail : il atteste de l’état du journal à ces dates.', discret: true },
        ],
      }
    case 'integrite':
      return {
        surtitre: 'Contrôle d’intégrité',
        titre: 'Vérification d’intégrité : à examiner',
        apercu: 'La vérification d’intégrité du journal de preuve signale des points à examiner.',
        blocs: [
          // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
          { t: 'p', texte: `La vérification d’intégrité du journal de preuve ${MARQUE.nomSign} signale les points ci-dessous. Examinez-les dès que possible.` },
          { t: 'liste', ton: 'rouge', titre: 'Points relevés', lignes: g.details ?? [] },
          ...(g.bouton ? [{ t: 'bouton' } as Bloc] : []),
        ],
      }
  }
}

/** Modèles adressés à l'entreprise elle-même (signés du nom de l'outil, MARQUE.nomSign, plutôt que par l'entreprise). */
const POUR_ENTREPRISE: readonly ModeleEmailSignature[] = ['refus', 'ancrage', 'integrite']

const LIBELLES_BOUTON: Partial<Record<ModeleEmailSignature, string>> = {
  a_signer: 'Lire et signer le document',
  relance: 'Lire et signer le document',
  progression_attente: 'Lire et signer à mon tour',
}

/* ───────────── Rendu HTML ───────────── */
const e = echapper
const br = (s: string) => e(s).replace(/\r?\n/g, '<br>')

function lienHttp(url: string): string | null {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : null
}

function paragraphe(b: Extract<Bloc, { t: 'p' }>): string {
  const couleur = b.discret ? GRIS : NUIT
  const taille = b.discret ? '13px' : '15px'
  return `<p class="marque-texte${b.discret ? ' marque-discret' : ''}" style="margin:0 0 16px;font-family:${TEXTE};font-size:${taille};line-height:1.6;color:${couleur};${b.fort ? 'font-weight:600;' : ''}">${br(b.texte)}</p>`
}

/** Encart du document : volontairement SANS icône imitant une pièce jointe (« PDF ») — motif d'hameçonnage écarté par les messageries. */
function encartDocument(g: GabaritSignature): string {
  if (!g.document) return ''
  const meta = [txt(g.document.ref) && `Réf. ${txt(g.document.ref)}`, typeof g.document.pages === 'number' && g.document.pages > 0 && `${g.document.pages} page${g.document.pages > 1 ? 's' : ''}`].filter(Boolean).join(' · ')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-encart" style="margin:4px 0 22px;background:${GLACIER};border:1px solid #D3E7F7;border-radius:12px">
<tr><td width="4" style="width:4px;background:${BLEU};border-radius:12px 0 0 12px;font-size:0;line-height:0">&nbsp;</td><td valign="middle" style="padding:14px 18px">
<div style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${BLEU}" class="marque-bleu">Document</div>
<div class="marque-titre" style="margin-top:3px;font-family:${TITRES};font-size:16px;font-weight:700;line-height:1.35;color:${NUIT}">${e(g.document.titre)}</div>
${meta ? `<div class="marque-discret" style="margin-top:3px;font-family:${TEXTE};font-size:13px;color:${GRIS}">${e(meta)}</div>` : ''}
</td></tr></table>`
}

function bouton(g: GabaritSignature): string {
  if (!g.bouton) return ''
  const url = lienHttp(g.bouton.url)
  if (!url) return ''
  const libelle = txt(g.bouton.libelle) || LIBELLES_BOUTON[g.modele] || 'Ouvrir'
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 8px"><tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" class="marque-bouton"><tr><td align="center" bgcolor="${ROUGE}" style="border-radius:12px;background:${ROUGE};box-shadow:0 4px 15px rgba(220,38,38,0.25)">
<a href="${e(url)}" target="_blank" style="display:inline-block;padding:15px 30px;font-family:${TITRES};font-size:16px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:12px">${e(libelle)}&nbsp;&rarr;</a>
</td></tr></table></td></tr></table>
<p class="marque-discret" style="margin:12px 0 22px;font-family:${TEXTE};font-size:12px;line-height:1.55;color:${GRIS};text-align:center">Le bouton ne fonctionne pas ? Copiez ce lien dans votre navigateur :<br><a href="${e(url)}" target="_blank" style="color:${BLEU};text-decoration:underline;word-break:break-all" class="marque-lien">${e(url)}</a></p>`
}

function blocCode(code: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px"><tr><td align="center" class="marque-encart" style="padding:26px 12px;background:${GLACIER};border:1.5px dashed #9FDFEC;border-radius:14px">
<div style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${BLEU}" class="marque-bleu">Code à usage unique</div>
<div class="marque-code marque-titre" style="margin-top:10px;font-family:${TITRES};font-size:42px;font-weight:700;letter-spacing:12px;line-height:1.1;color:${NUIT};padding-left:12px">${e(code)}</div>
</td></tr></table>`
}

function blocProgression(g: GabaritSignature): string {
  const p = g.progression
  if (!p) return ''
  const total = p.signes.length + p.restants.length
  const pct = total ? Math.round((p.signes.length / total) * 100) : 0
  const ligne = (nom: string, signe: boolean) =>
    `<tr><td class="marque-ligne" style="padding:10px 0;border-top:1px solid #E2ECF6;font-family:${TEXTE};font-size:14px;color:${NUIT}"><span class="marque-texte">${e(nom)}</span></td>
<td align="right" class="marque-ligne" style="padding:10px 0;border-top:1px solid #E2ECF6;white-space:nowrap">${
      signe
        ? `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#E3F4E9;font-family:${TEXTE};font-size:12px;font-weight:700;color:#15803D">&#10003; Signé</span>`
        : `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#FFF4E0;font-family:${TEXTE};font-size:12px;font-weight:700;color:#A15C00">En attente</span>`
    }</td></tr>`
  const barre =
    pct >= 100
      ? `<td height="6" style="height:6px;background:${CYAN};border-radius:3px;font-size:0;line-height:0">&nbsp;</td>`
      : pct <= 0
        ? `<td height="6" style="height:6px;background:#DCE8F4;border-radius:3px;font-size:0;line-height:0">&nbsp;</td>`
        : `<td width="${pct}%" height="6" style="height:6px;background:${CYAN};border-radius:3px 0 0 3px;font-size:0;line-height:0">&nbsp;</td><td height="6" style="height:6px;background:#DCE8F4;border-radius:0 3px 3px 0;font-size:0;line-height:0">&nbsp;</td>`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-carte2" style="margin:0 0 22px;border:1px solid #E2ECF6;border-radius:12px"><tr><td style="padding:16px 18px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${BLEU}" class="marque-bleu">Signataires</td>
<td align="right" class="marque-texte" style="font-family:${TITRES};font-size:14px;font-weight:700;color:${NUIT}">${p.signes.length} / ${total} signé${p.signes.length > 1 ? 's' : ''}</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 8px"><tr>${barre}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${p.signes.map((n) => ligne(n, true)).join('')}${p.restants.map((n) => ligne(n, false)).join('')}</table>
</td></tr></table>`
}

const TONS = {
  rouge: { fond: '#FDEEEB', bord: ROUGE, etiquette: '#C42A15', classe: 'marque-rouge' },
  vert: { fond: '#E9F7EE', bord: '#16A34A', etiquette: '#15803D', classe: 'marque-vert' },
  neutre: { fond: GLACIER, bord: CYAN, etiquette: BLEU, classe: 'marque-bleu' },
} as const

function blocChamps(b: Extract<Bloc, { t: 'champs' }>): string {
  const ton = TONS[b.ton]
  const lignes = b.lignes
    .map(
      ([k, v], i) =>
        `<tr><td style="padding:${i ? '12px' : '0'} 0 0"><div class="${ton.classe}" style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${ton.etiquette}">${e(k)}</div>
<div class="marque-texte" style="margin-top:3px;font-family:${k === 'Identifiant de preuve' ? MONO : TEXTE};font-size:${k === 'Identifiant de preuve' ? '13px' : '15px'};line-height:1.55;color:${NUIT};word-break:break-word">${br(v)}</div></td></tr>`,
    )
    .join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-accent" style="margin:0 0 22px;background:${ton.fond};border-left:4px solid ${ton.bord};border-radius:10px"><tr><td style="padding:16px 18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lignes}</table></td></tr></table>`
}

function blocListe(b: Extract<Bloc, { t: 'liste' }>): string {
  if (!b.lignes.length) return ''
  const ton = TONS[b.ton]
  const lignes = b.lignes
    .map(
      (l) =>
        `<tr><td valign="top" width="16" style="padding:4px 0;width:16px;font-family:${TEXTE};font-size:14px;line-height:1.55;color:${ton.bord}">&#8226;</td><td class="marque-texte" style="padding:4px 0;font-family:${TEXTE};font-size:14px;line-height:1.55;color:${NUIT};word-break:break-word">${br(l)}</td></tr>`,
    )
    .join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-accent" style="margin:0 0 22px;background:${ton.fond};border-left:4px solid ${ton.bord};border-radius:10px"><tr><td style="padding:14px 18px">
<div class="${ton.classe}" style="margin-bottom:6px;font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${ton.etiquette}">${e(b.titre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lignes}</table></td></tr></table>`
}

function blocMessage(b: Extract<Bloc, { t: 'message' }>): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td class="marque-accent" style="padding:14px 18px;background:${GLACIER};border-left:4px solid ${CYAN};border-radius:10px">
<div style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${BLEU}" class="marque-bleu">${e(b.auteur)}</div>
<div class="marque-texte" style="margin-top:5px;font-family:${TEXTE};font-size:15px;line-height:1.6;color:${NUIT};font-style:italic">${br(b.texte)}</div></td></tr></table>`
}

function rendreBloc(b: Bloc, g: GabaritSignature): string {
  switch (b.t) {
    case 'p':
      return paragraphe(b)
    case 'message':
      return blocMessage(b)
    case 'document':
      return encartDocument(g)
    case 'bouton':
      return bouton(g)
    case 'code':
      return blocCode(b.code)
    case 'progression':
      return blocProgression(g)
    case 'champs':
      return blocChamps(b)
    case 'liste':
      return blocListe(b)
  }
}

const STYLES = `
body{margin:0!important;padding:0!important;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:separate}
a{color:${BLEU}}
@media only screen and (max-width:620px){
  .marque-externe{padding:12px 8px!important}
  .marque-pad{padding-left:20px!important;padding-right:20px!important}
  .marque-h1{font-size:22px!important}
  .marque-code{font-size:32px!important;letter-spacing:8px!important;padding-left:8px!important}
  .marque-bouton{width:100%!important}
  .marque-bouton a{display:block!important;padding:15px 16px!important}
}
@media (prefers-color-scheme:dark){
  .marque-fond{background:#06101F!important}
  .marque-carte{background:#0F1E33!important;border-color:#1F3555!important}
  .marque-encart,.marque-carte2{background:#16294A!important;border-color:#24406A!important}
  .marque-accent{background:#16294A!important}
  .marque-rouge{color:#FF8F7A!important}
  .marque-vert{color:#6EDB97!important}
  .marque-texte,.marque-titre,.marque-h1{color:#EAF2FB!important}
  .marque-discret,.marque-pied{color:#9FB2C8!important}
  .marque-bleu{color:#7FD8EA!important}
  .marque-lien{color:#7FD8EA!important}
  .marque-ligne{border-color:#24406A!important}
}`

function pied(ent: Entreprise): string {
  const lignes = coordonnees(ent)
  const site = txt(ent.site)
  const lien = site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : ''
  const coord = lignes
    .map((l, i) => {
      if (i === 0) return `<strong class="marque-texte" style="font-family:${TITRES};font-size:14px;color:${NUIT}">${e(l)}</strong>`
      // Le site, s'il figure dans la ligne de contact, devient un lien.
      return site && l.includes(site) ? e(l).replace(e(site), `<a href="${e(lien)}" target="_blank" class="marque-lien" style="color:${BLEU};text-decoration:none">${e(site)}</a>`) : e(l)
    })
    .join('<br>')
  return `<tr><td class="marque-pad marque-pied" align="center" style="padding:24px 32px 8px;font-family:${TEXTE};font-size:12px;line-height:1.65;color:${GRIS};text-align:center">${coord}</td></tr>
<tr><td class="marque-pad" align="center" style="padding:14px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="marque-ligne" style="border-top:1px solid #D3E7F7;font-size:0;line-height:0;height:1px">&nbsp;</td></tr></table></td></tr>
<tr><td class="marque-pad marque-pied" align="center" style="padding:14px 32px 28px;font-family:${TEXTE};font-size:11px;line-height:1.6;color:${GRIS};text-align:center">${e(MENTION)}<br>${e(AUTO)}</td></tr>`
}

// ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign.
// L'en-tête l'affiche en deux couleurs : MARQUE.nom en blanc, la suite (« Sign ») en cyan.
const SUFFIXE_SIGN = MARQUE.nomSign.startsWith(MARQUE.nom) ? MARQUE.nomSign.slice(MARQUE.nom.length) : ''
const DEBUT_SIGN = SUFFIXE_SIGN ? MARQUE.nom : MARQUE.nomSign

function entete(avecLogo: boolean): string {
  const logo = avecLogo
    ? `<td valign="middle" width="46" style="width:46px;padding-right:12px"><img src="cid:${CID_LOGO}" width="46" height="46" alt="${e(MARQUE.nom)}" style="display:block;width:46px;height:46px;border:0;border-radius:50%;background:#ffffff"></td>`
    : ''
  return `<tr><td class="marque-pad" bgcolor="${NUIT}" style="background:${NUIT};padding:24px 32px 22px;border-radius:16px 16px 0 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${logo}
<td valign="middle" style="font-family:${TITRES};font-size:26px;font-weight:700;line-height:1;letter-spacing:-0.5px;color:#ffffff;white-space:nowrap">${e(DEBUT_SIGN)}<span style="color:${CYAN};font-weight:700">${e(SUFFIXE_SIGN)}</span></td></tr></table>
<div style="margin-top:14px;font-family:${TEXTE};font-size:10px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${CYAN}">Signature électronique simple</div>
</td></tr>
<tr><td height="4" style="height:4px;background:${CYAN};background-image:linear-gradient(90deg,${CYAN},${BLEU});font-size:0;line-height:0">&nbsp;</td></tr>`
}

function nomEntrepriseDe(ent: Entreprise): string {
  // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts)
  return txt(ent.nom) || txt(ent.raison) || MARQUE.nom
}

/** Rend un e-mail de signature (HTML + texte) à partir de son gabarit et des coordonnées de l'entreprise. */
export function rendreGabaritSignature(g: GabaritSignature, entreprise: Entreprise, avecLogo: boolean): { html: string; texte: string } {
  const nom = nomEntrepriseDe(entreprise)
  const c = contenu(g, nom)
  const salutation = txt(g.destinataire) ? `Bonjour ${txt(g.destinataire)},` : 'Bonjour,'
  const corps = c.blocs.map((b) => rendreBloc(b, g)).join('\n')
  // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
  const signe = POUR_ENTREPRISE.includes(g.modele) ? MARQUE.nomSign : nom
  const html = `<!doctype html>
<html lang="fr" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="format-detection" content="telephone=no,address=no,email=no,date=no">
<title>${e(c.titre)}</title><style>${STYLES}</style></head>
<body class="marque-fond" style="margin:0;padding:0;background:${GLACIER}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${GLACIER}">${e(c.apercu)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-fond" bgcolor="${GLACIER}" style="background:${GLACIER}"><tr><td align="center" class="marque-externe" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto">
<tr><td>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="marque-carte" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #DCEAF6;border-radius:16px;box-shadow:0 6px 24px rgba(31,41,55,0.06)">
${entete(avecLogo)}
<tr><td class="marque-pad" style="padding:32px 32px 14px">
<div class="marque-bleu" style="font-family:${TEXTE};font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${BLEU}">${e(c.surtitre)}</div>
<h1 class="marque-h1" style="margin:8px 0 20px;font-family:${TITRES};font-size:26px;font-weight:700;line-height:1.25;letter-spacing:-0.3px;color:${NUIT}">${e(c.titre)}</h1>
<p class="marque-texte" style="margin:0 0 14px;font-family:${TEXTE};font-size:15px;line-height:1.6;color:${NUIT}">${e(salutation)}</p>
${corps}
<p class="marque-texte" style="margin:6px 0 18px;font-family:${TEXTE};font-size:15px;line-height:1.6;color:${NUIT}">Cordialement,<br><strong>${e(signe)}</strong></p>
</td></tr>
</table>
</td></tr>
${pied(entreprise)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`
  return { html, texte: texteGabarit(g, c, salutation, signe, entreprise) }
}

/* ───────────── Rendu texte ───────────── */
function texteGabarit(g: GabaritSignature, c: Contenu, salutation: string, nom: string, ent: Entreprise): string {
  // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
  const out: string[] = [`${MARQUE.nomSign} — Signature électronique simple`, '', c.titre.toUpperCase(), '', salutation, '']
  for (const b of c.blocs) {
    switch (b.t) {
      case 'p':
        out.push(b.texte, '')
        break
      case 'message':
        out.push(`${b.auteur} :`, ...b.texte.split(/\r?\n/).map((l) => `> ${l}`), '')
        break
      case 'document':
        if (g.document) {
          const meta = [txt(g.document.ref) && `réf. ${txt(g.document.ref)}`, typeof g.document.pages === 'number' && g.document.pages > 0 && `${g.document.pages} page${g.document.pages > 1 ? 's' : ''}`].filter(Boolean).join(', ')
          out.push(`Document : ${g.document.titre}${meta ? ` (${meta})` : ''}`, '')
        }
        break
      case 'bouton': {
        const url = g.bouton && lienHttp(g.bouton.url)
        if (url) out.push(`${txt(g.bouton!.libelle) || LIBELLES_BOUTON[g.modele] || 'Ouvrir'} :`, url, '')
        break
      }
      case 'code':
        out.push(`Votre code : ${b.code}`, '')
        break
      case 'progression': {
        const p = g.progression
        if (p) {
          const total = p.signes.length + p.restants.length
          out.push(`Signataires (${p.signes.length} / ${total} signé${p.signes.length > 1 ? 's' : ''}) :`, ...p.signes.map((n) => `  ✓ ${n} — signé`), ...p.restants.map((n) => `  · ${n} — en attente`), '')
        }
        break
      }
      case 'champs':
        out.push(...b.lignes.map(([k, v]) => `${k} : ${v}`), '')
        break
      case 'liste':
        if (b.lignes.length) out.push(`${b.titre} :`, ...b.lignes.map((l) => `  - ${l}`), '')
        break
    }
  }
  out.push('Cordialement,', nom, '', '-- ', ...coordonnees(ent), '', MENTION, AUTO)
  return `${out.join('\n')}\n`
}
