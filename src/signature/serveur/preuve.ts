/**
 * Dossier de preuve au format destiné à l'affichage dans le CRM : `events` est la liste
 * d'affichage [date 'AAAA-MM-JJ', heure 'HH:MM:SS', titre, sous-titre, icône lucide] dérivée du journal chaîné.
 * Règles pures (aucun accès à la base).
 */
import { randomBytes } from 'node:crypto'
import type { ChampSignature, DossierPreuve, EvenementPreuve } from '@/signature/contrat'
import { MARQUE_SIGN, MENTION_LEGALE, NIVEAU, SIGNATAIRE_IMPLICITE, type ChampSignature as ChampSignatureComplet, type DossierPreuveComplet, type EvenementPreuveComplet, type MotifRefus, type Origine, type Refus, type Signataire, type TypeEvenementComplet } from '@/signature/contrat-complet'
import { ALG_PREUVE, ALGORITHME_CLE } from '@/signature/serveur/cles'
import { analyserUserAgent, heureParis, jourParis, masquerEmail } from '@/signature/serveur/contexte'

const LIBELLES: Record<ChampSignature['type'], string> = {
  signature: 'signature',
  paraphe: 'paraphes',
  date: 'date',
  nom: 'nom',
  mention: 'mention « Bon pour accord »',
  texte: 'texte libre',
  case: 'cases à cocher',
}

/** « 4 · signature, date, mention » (affiché par le CRM sous « Champs remplis »). */
export function resumeChamps(champs: ChampSignature[]): string {
  const types = [...new Set(champs.map((c) => LIBELLES[c.type]).filter(Boolean))]
  return `${champs.length}${types.length ? ` · ${types.join(', ')}` : ''}`
}

export const typesChamps = (champs: ChampSignature[]): string => [...new Set(champs.map((c) => LIBELLES[c.type]).filter(Boolean))].join(', ')

/** 'PRV-AAAA-XXXXXX' (6 caractères hexadécimaux majuscules, aléatoires). */
export function nouveauPreuveId(annee: number): string {
  return `PRV-${annee}-${randomBytes(3).toString('hex').toUpperCase()}`
}

const d = (ev: EvenementPreuve) => ev.details ?? {}
const s = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`

/** Une ligne d'affichage par entrée du journal (titres, sous-titres et icônes affichés par le CRM). */
export function ligneAffichage(ev: EvenementPreuve, ctx: { email: string; otpTo: string }): DossierPreuve['events'][number] {
  const ms = Date.parse(ev.le)
  const appareil = [ev.appareil, ev.navigateur].filter(Boolean).join(' · ')
  let titre = ''
  let sous = ''
  let icone = 'icon-circle'
  switch (ev.type) {
    case 'envoi':
      titre = 'Envoi de la demande de signature'
      sous = `à ${s(d(ev).destinataire) || ctx.email || '—'}`
      icone = 'icon-send'
      break
    case 'ouverture':
      titre = 'Document ouvert par le signataire'
      sous = appareil || 'lien ouvert'
      icone = 'icon-eye'
      break
    case 'lecture_complete':
      titre = 'Document lu en entier'
      sous = 'toutes les pages affichées'
      icone = 'icon-book-open'
      break
    case 'code_envoye':
      titre = 'Code de vérification envoyé'
      sous = `Email · ${s(d(ev).destinataire) || ctx.otpTo}`
      icone = 'icon-message-square-lock'
      break
    case 'code_valide': {
      const n = Number(d(ev).essais) || 1
      titre = 'Code validé — identité confirmée'
      sous = `6 chiffres · ${pluriel(n, 'tentative')}`
      icone = 'icon-shield-check'
      break
    }
    case 'code_refuse':
      titre = 'Code refusé'
      sous = `tentative ${s(d(ev).essai)} sur ${s(d(ev).essaisMax)}${d(ev).motif === 'expire' ? ' · code expiré' : d(ev).motif === 'bloque' ? ' · bloqué' : ''}`
      icone = 'icon-key'
      break
    case 'champs_remplis': {
      const n = Number(d(ev).nombre) || 0
      titre = `${pluriel(n, 'champ')} ${n > 1 ? 'remplis' : 'rempli'}`
      sous = s(d(ev).types)
      icone = 'icon-pen-line'
      break
    }
    case 'consentement':
      titre = 'Consentement du signataire'
      sous = 'case « J’ai lu le document et je consens à le signer » cochée'
      icone = 'icon-badge-check'
      break
    case 'signature':
      titre = 'Document signé'
      sous = 'consentement explicite « Je signe »'
      icone = 'icon-badge-check'
      break
    case 'scellement':
      titre = 'Scellement et horodatage'
      sous = `empreinte SHA-256 signée par la clé ${MARQUE_SIGN}` // ✏️ MARQUE.nomSign (src/marque.ts)
      icone = 'icon-lock'
      break
    case 'copie_envoyee':
      titre = 'Copie signée envoyée au signataire'
      sous = 'avec le certificat de preuve'
      icone = 'icon-mail-check'
      break
    case 'refus':
      titre = 'Signature refusée par le signataire'
      sous = s(d(ev).motif) || 'sans motif'
      icone = 'icon-file-x'
      break
    case 'annulation':
      titre = d(ev).motif === 'expiration' ? 'Lien expiré' : 'Demande annulée'
      sous = s(d(ev).motif) || 'par l’émetteur'
      icone = 'icon-ban'
      break
  }
  return [jourParis(ms), heureParis(ms), titre, sous, icone]
}

export type DonneesDossier = {
  preuveId: string
  keyId: string
  hashOrig: string
  hashSigned: string
  seal: string
  contexte: { ip?: string; userAgent?: string }
  signer: string
  email: string
  tel: string
  champs: ChampSignature[]
  journal: EvenementPreuve[]
  fichiers: DossierPreuve['fichiers']
}

export function construireDossier(x: DonneesDossier): DossierPreuve {
  const ua = analyserUserAgent(x.contexte.userAgent ?? '')
  const otpTo = masquerEmail(x.email)
  return {
    id: x.preuveId,
    engine: `${MARQUE_SIGN} (moteur interne)`, // ✏️ MARQUE.nomSign (src/marque.ts)
    alg: ALG_PREUVE,
    keyId: x.keyId,
    hashOrig: x.hashOrig,
    hashSigned: x.hashSigned,
    seal: x.seal,
    ip: x.contexte.ip ?? '',
    device: ua.appareil,
    os: ua.os,
    browser: ua.navigateur,
    signer: x.signer,
    email: x.email,
    tel: x.tel,
    otpCh: 'Email',
    otpTo,
    fields: resumeChamps(x.champs),
    events: x.journal.map((ev) => ligneAffichage(ev, { email: x.email, otpTo })),
    journal: x.journal,
    fichiers: x.fichiers,
  }
}

/* ------------------------------------------------------------------------------------------------------------------
 * Dossier de preuve COMPLET (DossierPreuveComplet) : composition pure à partir des données chargées par
 * dossier-complet.ts (enveloppe, signataires, journal signé, versions, ancrage).
 * ---------------------------------------------------------------------------------------------------------------- */

export type SignataireCharge = Signataire & {
  imageSignatureSha?: string | null
  certificatPem?: string | null
  certificatEmpreinte?: string | null
  hashSignature?: string | null
  signeLe?: string | null
  refuseLe?: string | null
  motifRefus?: string | null
  commentaireRefus?: string | null
}

export type DonneesDossierComplet = {
  enveloppe: {
    id: string
    preuveId?: string | null
    hashOrig: string
    hashSigned?: string | null
    seal?: string | null
    cleId?: string | null
    creeLe: string
    signeLe?: string | null
    champs: Partial<ChampSignatureComplet>[]
  }
  signataires: SignataireCharge[]
  journal: EvenementPreuveComplet[]
  versions: { id: string; version: number; versionPrecedente: string | null }[]
  ancrage?: { tete: string; le: string } | null
  /** Certificat personnel de chaque signataire (lu du PEM par dossier-complet.ts). */
  certificats: Record<string, { sujet: string; empreinte: string; delivreLe: string; valideJusquAu: string }>
}

const ORIGINE_DEFAUT: Origine = 'ordinateur'

function techniqueDepuis(ev: EvenementPreuveComplet): NonNullable<DossierPreuveComplet['technique']['ordinateur']> {
  const ua = typeof ev.details?.ua === 'string' ? ev.details.ua : [ev.appareil, ev.os, ev.navigateur].filter(Boolean).join(' · ')
  return { ip: ev.ip ?? '', userAgent: ua, appareil: ev.appareil ?? '', navigateur: ev.navigateur ?? '', os: ev.os ?? '' }
}

/** Compose le dossier complet (pur). */
export function composerDossierComplet(d: DonneesDossierComplet): DossierPreuveComplet {
  const j = d.journal
  const premier = (type: TypeEvenementComplet) => j.find((e) => e.type === type)
  const dernier = (type: TypeEvenementComplet) => [...j].reverse().find((e) => e.type === type)
  const pour = (signataireId: string) => j.filter((e) => e.signataireId === signataireId || ((!e.signataireId || e.signataireId === SIGNATAIRE_IMPLICITE) && d.signataires.length <= 1))
  const canal = (e: EvenementPreuveComplet) => String(e.details?.canal ?? '').toLowerCase()
  const derniereVersion = d.versions[0]

  const signataires: DossierPreuveComplet['signataires'] = d.signataires.map((s) => {
    const mien = pour(s.id)
    const codeValide = mien.filter((e) => e.type === 'code_valide')
    const certificat = d.certificats[s.id]
    return {
      id: s.id,
      type: s.type,
      prenom: s.prenom,
      nom: s.nom,
      ...(s.societe ? { societe: s.societe } : {}),
      ...(s.fonction ? { fonction: s.fonction } : {}),
      ...(s.role ? { role: s.role } : {}),
      email: s.email,
      ...(s.telephone ? { telephone: s.telephone } : {}),
      ...(s.qualite ? { qualite: s.qualite } : {}),
      ...(s.ordre !== undefined && s.ordre !== null ? { ordre: s.ordre } : {}),
      obligatoire: s.obligatoire,
      statut: s.statut,
      verifications: {
        email: codeValide.some((e) => canal(e) !== 'sms'),
        code: codeValide.length > 0,
        sms: codeValide.some((e) => canal(e) === 'sms'),
        qr: mien.some((e) => e.type === 'qr_utilise'),
      },
      ...(certificat ? { certificatPersonnel: certificat } : {}),
    }
  })

  const signatures: DossierPreuveComplet['signatures'] = d.signataires
    .filter((s) => s.statut === 'signe')
    .map((s) => {
      const mien = pour(s.id)
      const ev = [...mien].reverse().find((e) => e.type === 'signature_signataire' || e.type === 'signature' || e.type === 'dessin_valide')
      const champs = d.enveloppe.champs.filter((c) => !c.signataireId || c.signataireId === s.id).map((c) => c.id ?? '').filter(Boolean)
      return {
        signataireId: s.id,
        le: s.signeLe ?? ev?.le ?? '',
        image: s.imageSignatureSha ? `/api/files/${s.imageSignatureSha}?v=orig` : '',
        champs,
        origine: ev?.origine ?? ORIGINE_DEFAUT,
        hashSignature: s.hashSignature ?? d.enveloppe.hashSigned ?? '',
      }
    })

  const refus: Refus[] = d.signataires
    .filter((s) => s.statut === 'refuse')
    .map((s) => ({ signataireId: s.id, motif: (s.motifRefus ?? 'Autre motif') as MotifRefus, ...(s.commentaireRefus ? { commentaire: s.commentaireRefus } : {}), le: s.refuseLe ?? dernier('refus')?.le ?? '' }))

  const avecIp = j.filter((e) => e.ip)
  const ordinateur = avecIp.find((e) => (e.origine ?? ORIGINE_DEFAUT) === 'ordinateur')
  const telephone = avecIp.find((e) => e.origine === 'telephone')
  const sessions = [...new Set(avecIp.map((e) => [e.ip, e.appareil, e.os, e.navigateur].filter(Boolean).join(' · ')))]
  const qrCree = premier('qr_cree')
  const qrUtilise = premier('qr_utilise')
  const finalise = dernier('finalisation')
  const scelle = dernier('scellement')

  return {
    niveau: NIVEAU,
    mentionLegale: MENTION_LEGALE,
    document: {
      identifiant: d.enveloppe.preuveId ?? d.enveloppe.id,
      version: derniereVersion?.version ?? 1,
      ...(derniereVersion?.versionPrecedente ? { versionPrecedente: derniereVersion.versionPrecedente } : {}),
      hashInitial: d.enveloppe.hashOrig,
      hashFinal: d.enveloppe.hashSigned ?? '',
      creeLe: d.enveloppe.creeLe,
      envoyeLe: premier('envoi')?.le ?? d.enveloppe.creeLe,
      ...(d.enveloppe.signeLe ? { signeLe: d.enveloppe.signeLe } : {}),
      ...(finalise ? { finaliseLe: finalise.le } : {}),
      ...(scelle ? { scelleLe: scelle.le } : {}),
    },
    signataires,
    signatures,
    ...(refus.length ? { refus } : {}),
    technique: {
      ...(ordinateur ? { ordinateur: techniqueDepuis(ordinateur) } : {}),
      ...(telephone ? { telephone: techniqueDepuis(telephone) } : {}),
      sessions,
      ...(qrCree ? { qr: { creeLe: qrCree.le, ...(qrUtilise ? { utiliseLe: qrUtilise.le } : {}) } } : {}),
    },
    scellement: { keyId: d.enveloppe.cleId ?? '', algorithme: ALGORITHME_CLE, horodatage: `serveur ${MARQUE_SIGN} (horloge NTP)`, hashSigned: d.enveloppe.hashSigned ?? '', seal: d.enveloppe.seal ?? '' },
    journal: j,
    ...(d.ancrage ? { ancrage: d.ancrage } : {}),
  }
}
