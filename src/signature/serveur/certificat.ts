/**
 * Pages imprimées par Chromium (src/branchements/impression.ts, documentPdf) :
 * - « Certificat de signature » ajouté à la fin du PDF signé ;
 * - « Certificat de preuve » (document séparé) : journal complet, empreintes, clé.
 * Valeurs de style de la charte (Inter, nuit #1F2937, cyan #4F46E5), feuille = body > div > div.
 */
import type { DossierPreuve, EvenementPreuve } from '@/signature/contrat'
import { MARQUE } from '@/marque'
import { MARQUE_SIGN, MENTION_LEGALE, NIVEAU, type DossierPreuveComplet, type EvenementPreuveComplet } from '@/signature/contrat-complet'
import { MENTION_CERTIFICAT_PERSONNEL } from '@/signature/serveur/certificat-signataire'
import { dateLisible, heureParis, jourParis } from '@/signature/serveur/contexte'

const e = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const NUIT = '#1F2937'
const CYAN = '#4F46E5'
const GRIS = 'rgba(31,41,55,0.55)'
const BORD = 'rgba(31,41,55,0.12)'

const ligne = (k: string, v: string, mono = false) =>
  `<tr><td style="padding:6px 10px 6px 0;color:${GRIS};font-size:11px;white-space:nowrap;vertical-align:top">${e(k)}</td>` +
  `<td style="padding:6px 0;font-size:${mono ? 10 : 12}px;${mono ? 'font-family:ui-monospace,Menlo,monospace;' : ''}word-break:break-all;color:${NUIT}">${e(v)}</td></tr>`

const feuille = (titre: string, sousTitre: string, corps: string) =>
  `<div><div style="font-family:Inter,sans-serif;color:${NUIT};max-width:186mm;margin:0 auto">` +
  `<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1.5px solid ${CYAN};padding-bottom:8px;margin-bottom:14px">` +
  `<div><div style="font-family:Inter,sans-serif;font-size:18px;font-weight:700">${e(titre)}</div>` +
  `<div style="font-size:11px;color:${GRIS};margin-top:2px">${e(sousTitre)}</div></div>` +
  `<div style="font-size:11px;color:${GRIS}">${e(NIVEAU)}</div></div>${corps}</div></div>`

/** Clés techniques de `details` non affichées (signature de journal, User-Agent brut). */
const CLES_TECHNIQUES = new Set(['_journal', 'ua'])
const detailsLisibles = (d: Record<string, unknown> | undefined): string =>
  d
    ? Object.entries(d)
        .filter(([k]) => !CLES_TECHNIQUES.has(k))
        .map(([k, v]) => `${k} : ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
        .join(' · ')
    : ''
const titreSection = (t: string) => `<div style="font-family:Inter,sans-serif;font-size:13px;font-weight:600;margin:18px 0 6px;border-bottom:1px solid ${BORD};padding-bottom:4px">${e(t)}</div>`

export type DonneesPageCertificat = {
  document: string
  reference: string
  signataire: string
  email: string
  signeLe: number
  hashOrig: string
  preuveId: string
  keyId: string
  entreprise: string
  champs: number
}

/** Page « Certificat de signature » (dernière page du PDF signé). */
export function htmlPageCertificat(d: DonneesPageCertificat): string {
  const corps =
    `<table style="border-collapse:collapse;width:100%">` +
    ligne('Document', `${d.document}${d.reference ? ` (${d.reference})` : ''}`) +
    ligne('Signataire', d.signataire) +
    ligne('Adresse e-mail', d.email) +
    ligne('Signé le', `${dateLisible(d.signeLe)} (heure de Paris)`) +
    ligne('Champs remplis', String(d.champs)) +
    ligne('Empreinte du document d’origine (SHA-256)', d.hashOrig, true) +
    ligne('Identifiant de preuve', d.preuveId) +
    ligne('Clé de scellement', d.keyId) +
    `</table>` +
    `<div style="margin-top:16px;padding:10px 12px;border:1px solid ${BORD};border-radius:8px;font-size:11px;line-height:1.5">` +
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign ; entreprise par défaut = MARQUE.nom
    `${e(NIVEAU)}. ${e(MENTION_LEGALE)} Consentement explicite recueilli, document scellé (PAdES, certificat ${e(MARQUE_SIGN)}) et horodaté par le serveur ${e(MARQUE_SIGN)} (horloge NTP) de ${e(d.entreprise) || e(MARQUE.nom)}. ` +
    `Le dossier de preuve complet (journal chaîné, empreintes, certificat) est conservé par ${e(d.entreprise) || e(MARQUE.nom)} et peut être vérifié sans tiers.</div>`
  return feuille('Certificat de signature', `Preuve ${d.preuveId}`, corps)
}

export type DonneesCertificatPreuve = {
  preuve: DossierPreuve
  document: string
  reference: string
  entreprise: string
  certificatPem: string
  empreinteCle: string
  signeLe: number
}

/** Certificat de preuve (document à part) : identité, empreintes, sceau, journal chaîné complet. */
export function htmlCertificatPreuve(d: DonneesCertificatPreuve): string {
  const p = d.preuve
  const evenement = (ev: EvenementPreuve) => {
    const ms = Date.parse(ev.le)
    const ctx = [ev.ip, ev.appareil, ev.os, ev.navigateur].filter(Boolean).join(' · ')
    const details = detailsLisibles(ev.details)
    return (
      `<tr style="border-top:1px solid ${BORD}"><td style="padding:5px 8px 5px 0;font-size:10px;white-space:nowrap;vertical-align:top">${ev.n}</td>` +
      `<td style="padding:5px 8px 5px 0;font-size:10px;white-space:nowrap;vertical-align:top">${e(jourParis(ms))} ${e(heureParis(ms))}</td>` +
      `<td style="padding:5px 8px 5px 0;font-size:10px;vertical-align:top"><b>${e(ev.type)}</b>${ctx ? `<br><span style="color:${GRIS}">${e(ctx)}</span>` : ''}${details ? `<br><span style="color:${GRIS}">${e(details)}</span>` : ''}</td>` +
      `<td style="padding:5px 0;font-size:8.5px;font-family:ui-monospace,Menlo,monospace;word-break:break-all;vertical-align:top;color:${GRIS}">${e(ev.empreinte)}</td></tr>`
    )
  }
  const corps =
    `<table style="border-collapse:collapse;width:100%">` +
    ligne('Document', `${d.document}${d.reference ? ` (${d.reference})` : ''}`) +
    ligne('Signataire', `${p.signer} · ${p.email}`) +
    ligne('Signé le', `${dateLisible(d.signeLe)} (heure de Paris)`) +
    ligne('Vérification d’identité', `${p.otpCh} · code à 6 chiffres envoyé à ${p.otpTo}`) +
    ligne('Appareil', `${p.device} · ${p.os} · ${p.browser} · IP ${p.ip}`) +
    ligne('Champs remplis', p.fields) +
    ligne('Moteur', p.engine) +
    ligne('Algorithme', p.alg) +
    ligne('Clé de scellement', `${p.keyId} · empreinte du certificat ${d.empreinteCle}`, true) +
    ligne('Empreinte du document d’origine', p.hashOrig, true) +
    ligne('Empreinte du document signé', p.hashSigned, true) +
    ligne('Sceau (RSA-PSS de l’empreinte signée)', p.seal, true) +
    `</table>` +
    `<div style="font-family:Inter,sans-serif;font-size:13px;font-weight:600;margin:18px 0 6px;border-bottom:1px solid ${BORD};padding-bottom:4px">Journal chaîné (${p.journal.length} entrées)</div>` +
    `<table style="border-collapse:collapse;width:100%"><tr><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">N°</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">Horodatage (Paris)</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">Événement</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 0 4px">Empreinte SHA-256</th></tr>` +
    p.journal.map(evenement).join('') +
    `</table>` +
    `<div style="font-family:Inter,sans-serif;font-size:13px;font-weight:600;margin:18px 0 6px;border-bottom:1px solid ${BORD};padding-bottom:4px">Certificat de la clé ${e(p.keyId)}</div>` +
    `<pre style="font-size:8px;font-family:ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;margin:0;color:${GRIS}">${e(d.certificatPem.trim())}</pre>` +
    `<div style="margin-top:14px;font-size:10px;color:${GRIS};line-height:1.5">Chaque entrée du journal contient l’empreinte SHA-256 de l’entrée précédente : toute modification rompt la chaîne. Horodatage par l’horloge du serveur (NTP), sans tiers. Vérification : page /verifier de l’espace client ${e(d.entreprise)}.</div>`
  return feuille('Certificat de preuve', `Preuve ${p.id} · ${NIVEAU}`, corps)
}

export type DonneesCertificatPreuveComplet = {
  dossier: DossierPreuveComplet
  document: string
  reference: string
  entreprise: string
  /** Certificat (PEM) et empreinte de la clé de scellement. */
  certificatPem: string
  empreinteCle: string
  /** Fichiers joints au dossier (noms), pour la section « Pièces ». */
  pieces?: string[]
}

type Technique = { ip: string; userAgent: string; appareil: string; navigateur: string; os: string }

/** Dossier de preuve COMPLET : document et versions, signataires et vérifications, signatures, refus, technique, scellement, journal signé, ancrage. */
export function htmlCertificatPreuveComplet(d: DonneesCertificatPreuveComplet): string {
  const x = d.dossier
  const quand = (iso?: string) => (iso ? `${dateLisible(Date.parse(iso))} (heure de Paris)` : '—')
  const nomSignataire = (s: DossierPreuveComplet['signataires'][number]) => [s.prenom, s.nom].filter(Boolean).join(' ') + (s.societe ? ` · ${s.societe}` : '') + (s.qualite ? ` — ${s.qualite}` : '')
  const ouiNon = (b: boolean) => (b ? 'oui' : 'non')
  const evenement = (ev: EvenementPreuveComplet) => {
    const ms = Date.parse(ev.le)
    const ctx = [ev.ip, ev.appareil, ev.os, ev.navigateur, ev.origine ? `origine : ${ev.origine}` : ''].filter(Boolean).join(' · ')
    const details = detailsLisibles(ev.details)
    return (
      `<tr style="border-top:1px solid ${BORD}"><td style="padding:5px 8px 5px 0;font-size:10px;white-space:nowrap;vertical-align:top">${ev.n}</td>` +
      `<td style="padding:5px 8px 5px 0;font-size:10px;white-space:nowrap;vertical-align:top">${e(jourParis(ms))} ${e(heureParis(ms))}</td>` +
      `<td style="padding:5px 8px 5px 0;font-size:10px;vertical-align:top"><b>${e(ev.type)}</b>${ctx ? `<br><span style="color:${GRIS}">${e(ctx)}</span>` : ''}${details ? `<br><span style="color:${GRIS}">${e(details)}</span>` : ''}</td>` +
      `<td style="padding:5px 0;font-size:8px;font-family:ui-monospace,Menlo,monospace;word-break:break-all;vertical-align:top;color:${GRIS}">${e(ev.empreinte)}<br>${ev.signatureJournal ? `signée · ${e(ev.cleJournalId)}` : 'non signée'}</td></tr>`
    )
  }
  const technique = (t: Technique | undefined) => (t ? `${t.appareil} · ${t.os} · ${t.navigateur} · IP ${t.ip}` : '—')
  const corps =
    `<div style="margin-bottom:12px;padding:10px 12px;border:1px solid ${BORD};border-radius:8px;font-size:11px;line-height:1.5"><b>${e(x.niveau)}</b><br>${e(x.mentionLegale)}</div>` +
    titreSection('Document') +
    `<table style="border-collapse:collapse;width:100%">` +
    ligne('Document', `${d.document}${d.reference ? ` (${d.reference})` : ''}`) +
    ligne('Identifiant de preuve', x.document.identifiant) +
    ligne('Version', `${x.document.version}${x.document.versionPrecedente ? ` (précédente : ${x.document.versionPrecedente})` : ''}`) +
    ligne('Créé le', quand(x.document.creeLe)) +
    ligne('Envoyé le', quand(x.document.envoyeLe)) +
    ligne('Signé le', quand(x.document.signeLe)) +
    ligne('Finalisé le', quand(x.document.finaliseLe)) +
    ligne('Scellé le', quand(x.document.scelleLe)) +
    ligne('Empreinte initiale (SHA-256, au dépôt)', x.document.hashInitial, true) +
    ligne('Empreinte finale (SHA-256, document scellé)', x.document.hashFinal, true) +
    `</table>` +
    titreSection(`Signataires (${x.signataires.length})`) +
    x.signataires
      .map(
        (s) =>
          `<table style="border-collapse:collapse;width:100%;margin-bottom:8px">` +
          ligne('Signataire', `${nomSignataire(s)} · ${s.email}${s.telephone ? ` · ${s.telephone}` : ''} · ${s.type}${s.obligatoire ? '' : ' (facultatif)'} · statut : ${s.statut}`) +
          ligne('Vérifications', `e-mail : ${ouiNon(s.verifications.email)} · code à usage unique : ${ouiNon(s.verifications.code)} · SMS : ${ouiNon(s.verifications.sms)} · QR code (dessin sur téléphone) : ${ouiNon(s.verifications.qr)}`) +
          (s.certificatPersonnel
            ? ligne('Certificat personnel', `${s.certificatPersonnel.sujet} · empreinte ${s.certificatPersonnel.empreinte} · délivré le ${quand(s.certificatPersonnel.delivreLe)} · valide jusqu’au ${quand(s.certificatPersonnel.valideJusquAu)}. ${MENTION_CERTIFICAT_PERSONNEL}.`)
            : '') +
          `</table>`,
      )
      .join('') +
    titreSection(`Signatures (${x.signatures.length})`) +
    (x.signatures.length
      ? `<table style="border-collapse:collapse;width:100%">` +
        x.signatures
          .map((s) => {
            const sig = x.signataires.find((y) => y.id === s.signataireId)
            return ligne(sig ? nomSignataire(sig) : s.signataireId, `le ${quand(s.le)} · depuis : ${s.origine} · champs : ${s.champs.length ? s.champs.join(', ') : '—'} · empreinte du PDF signé : ${s.hashSignature || '—'}${s.image ? ` · image : ${s.image}` : ''}`)
          })
          .join('') +
        `</table>`
      : `<div style="font-size:11px;color:${GRIS}">Aucune signature.</div>`) +
    (x.refus?.length
      ? titreSection(`Refus (${x.refus.length})`) +
        `<table style="border-collapse:collapse;width:100%">` +
        x.refus.map((r) => ligne(x.signataires.find((y) => y.id === r.signataireId)?.nom ?? r.signataireId, `${r.motif}${r.commentaire ? ` — ${r.commentaire}` : ''} · le ${quand(r.le)}`)).join('') +
        `</table>`
      : '') +
    titreSection('Technique') +
    `<table style="border-collapse:collapse;width:100%">` +
    ligne('Ordinateur', technique(x.technique.ordinateur)) +
    ligne('Téléphone', technique(x.technique.telephone)) +
    ligne('Sessions', x.technique.sessions.length ? x.technique.sessions.join(' ; ') : '—') +
    (x.technique.qr ? ligne('QR code', `créé le ${quand(x.technique.qr.creeLe)}${x.technique.qr.utiliseLe ? `, utilisé le ${quand(x.technique.qr.utiliseLe)}` : ''}`) : '') +
    `</table>` +
    titreSection(`Scellement ${MARQUE_SIGN}`) + // ✏️ MARQUE.nomSign (src/marque.ts)
    `<table style="border-collapse:collapse;width:100%">` +
    ligne('Clé de scellement', `${x.scellement.keyId} · empreinte du certificat ${d.empreinteCle}`, true) +
    ligne('Algorithme', x.scellement.algorithme) +
    ligne('Horodatage', x.scellement.horodatage) +
    ligne('Empreinte du document signé', x.scellement.hashSigned, true) +
    ligne('Sceau (RSA-PSS de l’empreinte signée)', x.scellement.seal, true) +
    `</table>` +
    titreSection(`Journal signé (${x.journal.length} entrées)`) +
    `<table style="border-collapse:collapse;width:100%"><tr><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">N°</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">Horodatage (Paris)</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 8px 4px 0">Événement</th><th style="text-align:left;font-size:9px;color:${GRIS};padding:0 0 4px">Empreinte SHA-256 · signature</th></tr>` +
    x.journal.map(evenement).join('') +
    `</table>` +
    titreSection('Ancrage') +
    (x.ancrage ? `<div style="font-size:10px;font-family:ui-monospace,Menlo,monospace;word-break:break-all">Tête du journal ancrée le ${e(quand(x.ancrage.le))} : ${e(x.ancrage.tete)}</div>` : `<div style="font-size:11px;color:${GRIS}">Aucun ancrage postérieur au scellement pour l’instant (ancrage quotidien à 23 h 30).</div>`) +
    (d.pieces?.length ? titreSection('Pièces du dossier') + `<div style="font-size:11px">${d.pieces.map(e).join('<br>')}</div>` : '') +
    titreSection(`Certificat de la clé ${x.scellement.keyId}`) +
    `<pre style="font-size:8px;font-family:ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;margin:0;color:${GRIS}">${e(d.certificatPem.trim())}</pre>` +
    `<div style="margin-top:14px;font-size:10px;color:${GRIS};line-height:1.5">Chaque entrée du journal contient l’empreinte SHA-256 de l’entrée précédente et porte la signature RSA-PSS de son empreinte par la clé journal ${MARQUE_SIGN} (distincte de la clé de scellement) : toute modification, suppression ou réorganisation est détectable. Horodatage : serveur ${MARQUE_SIGN} (horloge NTP), sans tiers. Vérification : page /verifier de l’espace client ${e(d.entreprise)}.</div>`
  return feuille('Dossier de preuve', `Preuve ${x.document.identifiant} · ${NIVEAU}`, corps)
}
