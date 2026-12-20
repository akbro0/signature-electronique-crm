/**
 * Scellement d'une enveloppe signée : incrustation des champs, page « Certificat de signature », PAdES (clé de scellement de l'outil),
 * sceau du dossier de preuve, certificat de preuve PDF + ZIP, réécriture du document `docs` (horloge serveur) et
 * mise en file de l'e-mail « Votre document signé ». Tout se fait dans UNE transaction (ligne de l'enveloppe
 * verrouillée : une seule signature possible, jamais deux).
 *
 * `scellerEnveloppe` (la partie PDF / preuve / document / e-mails) est partagée avec la finalisation
 * d'une enveloppe à plusieurs signataires (./signataires.ts) ; `signer` reste le parcours à un signataire.
 */
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { enveloppes } from '@/schema'
import { documentPdf, Imprimante } from '@/branchements/impression'
import { prendreVerrouSync, type BaseSync, type TxSync } from '@/branchements/moteur-crm'
import type { ChampSignature, DossierPreuve } from '@/signature/contrat'
import type { ChampSignature as ChampComplet } from '@/signature/contrat-complet'
import { htmlCertificatPreuve, htmlPageCertificat } from '@/signature/serveur/certificat'
import { chargerCles, sceller, type Cles, type OptionsCles } from '@/signature/serveur/cles'
import { produireDossierPreuveComplet } from '@/signature/serveur/dossier-complet'
import { dateLisible, jourParis } from '@/signature/serveur/contexte'
import { lireElement, lireFichier, lireSection, mettreEnFileEmail, reecrireDansTransaction, stockerFichier, urlFichier } from '@/branchements/documents-crm'
import { FichierAbsent, STATUTS_ACTIFS, verifierSession, type Enveloppe, type StatutEnveloppe } from '@/signature/serveur/enveloppes'
import { journaliser, lireJournal } from '@/signature/serveur/journal'
import { compterPages, fusionner, incrusterChamps, scellerPades } from '@/signature/serveur/pdf'
import { construireDossier, nouveauPreuveId, typesChamps } from '@/signature/serveur/preuve'
import type { Contexte, Imprimeur } from '@/signature/serveur/types'
import { numeroDe } from '@/branchements/divers'
import { MARQUE } from '@/marque'

export type DemandeSignature = {
  enveloppeId: string
  /** Champs avec leur valeur ; seules les valeurs sont lues, les positions sont celles de l'enveloppe. */
  champs: Pick<ChampSignature, 'id' | 'valeur'>[]
  consentement: boolean
  /** Jeton de session renvoyé par verifierCode (obligatoire). */
  sessionJeton: string
  contexte: Contexte
}

export type OptionsScellement = {
  imprimeur?: Imprimeur
  maintenant?: () => number
  cles?: Cles | OptionsCles
}

export type ResultatSignature =
  | { ok: true; preuve: DossierPreuve; fichierSigneSha: string; enveloppeId: string }
  | { ok: false; raison: 'introuvable' | 'etat' | 'expiree' | 'session' | 'consentement' | 'champs'; message: string }

const refus = (raison: Exclude<ResultatSignature, { ok: true }>['raison'], message: string): ResultatSignature => ({ ok: false, raison, message })
const texte = (v: unknown) => (typeof v === 'string' ? v : '')
const aucuneRessource = async () => null

/** Fusionne les valeurs saisies avec les champs de l'enveloppe ; null si un champ obligatoire manque. */
export function fusionnerChamps(modele: ChampSignature[], saisis: Pick<ChampSignature, 'id' | 'valeur'>[]): ChampSignature[] | null {
  const valeurs = new Map(saisis.map((c) => [c.id, texte(c.valeur).trim()]))
  const champs: ChampSignature[] = []
  for (const m of modele) {
    const valeur = valeurs.get(m.id) ?? ''
    if (m.type === 'signature' && !valeur.startsWith('data:image/')) return null
    if (m.type === 'paraphe' && valeur && !valeur.startsWith('data:image/')) return null
    if (m.type === 'case') champs.push({ ...m, valeur: valeur === 'oui' ? 'oui' : '' })
    else champs.push({ ...m, valeur: valeur.slice(0, m.type === 'signature' || m.type === 'paraphe' ? 2_000_000 : 500) })
  }
  return champs
}

/** Un signataire tel que le scellement le connaît (nom affiché, e-mail, téléphone, mention de qualité). */
export type Cosignataire = { id?: string; nom: string; email: string; tel?: string; qualite?: string }

/** Hauteur (en % de page) de la mention de qualité imprimée sous une signature. */
const HAUTEUR_QUALITE = 2.4

/**
 * Champs à incruster : les champs « qualite » reçoivent la mention du signataire ; sous la première signature de
 * chaque signataire qui a une mention de qualité et aucun champ « qualite », une ligne « Nom — qualité » est ajoutée
 * Règle pure.
 */
export function avecMentionsQualite(champs: ChampComplet[], signataires: Cosignataire[]): ChampComplet[] {
  const sortie: ChampComplet[] = []
  const principal = signataires[0]
  const parId = new Map(signataires.filter((s) => s.id).map((s) => [s.id as string, s]))
  const signataireDe = (c: ChampComplet): Cosignataire | undefined => (c.signataireId ? parId.get(c.signataireId) : principal)
  const dejaMentionnes = new Set<string>()
  for (const c of champs) {
    const s = signataireDe(c)
    if (c.type === 'qualite') {
      sortie.push({ ...c, valeur: texte(c.valeur).trim() || s?.qualite || '' })
      if (s) dejaMentionnes.add(s.id ?? '')
    } else sortie.push(c)
  }
  for (const c of champs) {
    if (c.type !== 'signature') continue
    const s = signataireDe(c)
    if (!s?.qualite || dejaMentionnes.has(s.id ?? '')) continue
    dejaMentionnes.add(s.id ?? '')
    sortie.push({
      id: `${c.id}-qualite`,
      type: 'texte',
      page: c.page,
      x: c.x,
      y: Math.min(100 - HAUTEUR_QUALITE, c.y + c.h),
      w: Math.min(100 - c.x, Math.max(c.w, 40)),
      h: HAUTEUR_QUALITE,
      valeur: `${s.nom} — ${s.qualite}`,
      signataireId: c.signataireId ?? s.id ?? '',
      obligatoire: false,
    })
  }
  return sortie
}

export type DonneesScellement = {
  env: Enveloppe
  /** Tous les champs de l'enveloppe, avec leurs valeurs. */
  champs: ChampSignature[]
  /** Signataires (au moins un) : noms et adresses du certificat et de la preuve, destinataires des copies. */
  signataires: Cosignataire[]
  contexte: Contexte
  /** Horodatage de la (dernière) signature. */
  tSignature: number
  imprimeur: Imprimeur
  maintenant: () => number
  cles: Cles
  /** Champs supplémentaires de doc.sig à réécrire (ex. signataires[] mis à jour). */
  sigSupplement?: Record<string, unknown>
}

/**
 * Scelle une enveloppe dont tous les champs sont remplis (la ligne doit être verrouillée par l'appelant) : PDF
 * incrusté + page « Certificat de signature » + PAdES, sceau, certificat de preuve, ZIP, enveloppe « signee »,
 * document du CRM réécrit « signé », e-mail « Votre document signé » à chaque signataire. Infrastructure absente
 * (fichier, clés, navigateur) : erreur levée, rien n'est écrit.
 */
export async function scellerEnveloppe(tx: TxSync, dossier: string, d: DonneesScellement): Promise<{ preuve: DossierPreuve; fichierSigneSha: string }> {
  const { env, champs, contexte: ctx, tSignature, imprimeur, maintenant, cles } = d
  const signataires = d.signataires.length ? d.signataires : [{ nom: env.signataireNom, email: env.signataireEmail }]
  const orig = await lireFichier(dossier, env.fichierOrigSha)
  if (!orig) throw new FichierAbsent(env.fichierOrigSha)
  const doc = await lireElement(tx, 'docs', env.documentId)
  const contact = await lireElement(tx, 'contacts', env.compteId)
  const entreprise = await lireSection(tx, 'entreprise')
  // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
  const nomEntreprise = texte(entreprise.nom).trim() || texte(entreprise.raison).trim() || MARQUE.nom
  const titre = texte(doc?.data.title) || 'Document'
  const ref = numeroDe(doc?.data)
  const noms = signataires.map((s) => s.nom).join(', ')
  const emails = [...new Set(signataires.map((s) => s.email).filter(Boolean))]
  const preuveId = nouveauPreuveId(Number(jourParis(tSignature).slice(0, 4)))

  // 1. PDF : champs incrustés (mentions de qualité comprises), page « Certificat de signature », scellement PAdES.
  const aIncruster = avecMentionsQualite(champs as ChampComplet[], signataires) as unknown as ChampSignature[]
  const rempli = await incrusterChamps(orig, aIncruster, { nomSignataire: signataires[0]!.nom, dateTexte: jourParis(tSignature).split('-').reverse().join('/') })
  const page = await imprimeur.imprimer(
    await documentPdf(
      htmlPageCertificat({ document: titre, reference: ref, signataire: noms, email: emails.join(', '), signeLe: tSignature, hashOrig: env.hashOrig, preuveId, keyId: cles.keyId, entreprise: nomEntreprise, champs: champs.length }),
      'Certificat de signature',
    ),
    aucuneRessource,
  )
  const complet = await fusionner(rempli, page)
  const tScellement = maintenant()
  const signe = await scellerPades(complet, cles, { signingTime: new Date(tScellement), nom: nomEntreprise, contact: texte(entreprise.email).trim(), lieu: 'France' })
  const hashSigned = createHash('sha256').update(signe).digest('hex')
  const seal = sceller(cles, hashSigned)
  const nomSigne = `${ref || titre}-signé.pdf`
  const fichierSigneSha = await stockerFichier(tx, dossier, signe, nomSigne, 'application/pdf', await compterPages(signe), { immuable: true })
  await journaliser(tx, env.id, { type: 'scellement', details: { hashSigned, keyId: cles.keyId, preuveId, alg: 'PAdES · RSA PKCS#1 v1.5 · SHA-256', sceau: 'RSA-PSS · SHA-256' } }, tScellement)
  await journaliser(tx, env.id, { type: 'copie_envoyee', details: { destinataire: emails.join(', '), pieces: [nomSigne, `${preuveId}-certificat.pdf`] } }, maintenant())

  // 2. Dossier de preuve (journal complet), certificat de preuve PDF, ZIP.
  const journal = await lireJournal(tx, env.id)
  const sansFichiers = construireDossier({
    preuveId,
    keyId: cles.keyId,
    hashOrig: env.hashOrig,
    hashSigned,
    seal,
    contexte: ctx,
    signer: noms,
    email: emails.join(', '),
    tel: signataires.map((s) => s.tel ?? '').find(Boolean) || texte(contact?.data.tel),
    champs,
    journal,
    fichiers: { signe: '', certificat: '', zip: '' },
  })
  const certificat = await imprimeur.imprimer(
    await documentPdf(htmlCertificatPreuve({ preuve: sansFichiers, document: titre, reference: ref, entreprise: nomEntreprise, certificatPem: cles.certificatPem, empreinteCle: cles.empreinte, signeLe: tSignature }), 'Certificat de preuve'),
    aucuneRessource,
  )
  const nomCertificat = `${preuveId}-certificat.pdf`
  const fichierCertificatSha = await stockerFichier(tx, dossier, certificat, nomCertificat, 'application/pdf', await compterPages(certificat), { immuable: true })
  await tx
    .update(enveloppes)
    .set({ statut: 'signee', signeLe: new Date(tSignature), champs, fichierSigneSha, hashSigned, fichierCertificatSha, seal, cleId: cles.keyId, preuveId })
    .where(eq(enveloppes.id, env.id))

  // 2 bis. Dossier de preuve COMPLET : signataires, certificats personnels, journal signé, versions,
  // ancrage → PDF « Dossier de preuve » + ZIP complet (PDF signé, certificat, images des signatures, certificats, JSON).
  // Le ZIP du dossier de preuve affiché par le CRM est celui-là.
  const dossierComplet = await produireDossierPreuveComplet(tx, dossier, env.id, { imprimeur, maintenant: tScellement })
  const fichierZipSha = dossierComplet.fichierZipSha
  await tx.update(enveloppes).set({ fichierZipSha }).where(eq(enveloppes.id, env.id))
  const preuve: DossierPreuve = {
    ...sansFichiers,
    fichiers: { signe: urlFichier(fichierSigneSha), certificat: urlFichier(fichierCertificatSha), zip: dossierComplet.urls.zip, dossier: dossierComplet.urls.dossierPdf },
    complet: dossierComplet.dossier,
  }

  // 3. Document du CRM (moteur de synchronisation, horloge serveur) et e-mail à chaque signataire.
  await prendreVerrouSync(tx)
  const jour = jourParis(tSignature)
  const sig = (doc?.data.sig && typeof doc.data.sig === 'object' ? doc.data.sig : {}) as Record<string, unknown>
  if (doc) {
    await reecrireDansTransaction(
      tx,
      'docs',
      env.documentId,
      {
        status: 'signé',
        signedVia: 'électronique',
        signedAt: jour,
        sig: { ...sig, enveloppeId: env.id, signedAt: jour, viewedAt: texte(sig.viewedAt) || jourParis(env.ouvertLe?.getTime() ?? tSignature), ...(d.sigSupplement ?? {}) },
        urlSigne: urlFichier(fichierSigneSha),
        proof: preuve,
      },
      tScellement,
    )
  }
  for (const s of signataires.filter((x, i, l) => x.email && l.findIndex((y) => y.email === x.email) === i)) {
    await mettreEnFileEmail(
      tx,
      {
        cid: env.compteId,
        to: s.email,
        subject: `Votre document signé${ref ? ` — ${ref}` : ''}`,
        body:
          `Bonjour ${s.nom},\n\nVotre document « ${titre} » a été signé électroniquement le ${dateLisible(tSignature)}` +
          `${signataires.length > 1 ? ` par ${noms}` : ''}. Le document signé est joint à cet e-mail.\n\nIdentifiant de preuve : ${preuveId}\n\n${nomEntreprise}`,
        // Seul le PDF signé est joint : le certificat de preuve et le dossier (ZIP) restent dans le CRM.
        fichiers: [{ nom: nomSigne, url: urlFichier(fichierSigneSha), taille: signe.byteLength, doc: env.documentId }],
        modele: 'signature',
        gabarit: { modele: 'signature', destinataire: s.nom, document: { titre, ...(ref ? { ref } : {}) }, progression: { signes: signataires.map((x) => x.nom), restants: [] }, preuveId },
      },
      maintenant(),
    )
  }
  return { preuve, fichierSigneSha }
}

/**
 * Signe et scelle l'enveloppe (parcours à un signataire). Les erreurs d'infrastructure (clés absentes,
 * navigateur absent, fichier manquant) sont levées ; les refus métier sont renvoyés ({ ok: false }).
 * NE renvoie jamais « ok » sans scellement réel.
 */
export async function signer(base: BaseSync, dossier: string, demande: DemandeSignature, options: OptionsScellement = {}): Promise<ResultatSignature> {
  const maintenant = options.maintenant ?? Date.now
  const imprimeurFourni = options.imprimeur
  const imprimeur: Imprimeur = imprimeurFourni ?? new Imprimante()
  try {
    return await base.transaction(async (tx) => {
      const [env] = await tx.select().from(enveloppes).where(eq(enveloppes.id, demande.enveloppeId)).for('update')
      if (!env) return refus('introuvable', 'Demande de signature introuvable.')
      const t0 = maintenant()
      const statut = env.statut as StatutEnveloppe
      if (statut === 'expiree' || (STATUTS_ACTIFS.includes(statut) && env.expireLe.getTime() <= t0)) return refus('expiree', 'Ce lien de signature a expiré.')
      if (!STATUTS_ACTIFS.includes(statut)) return refus('etat', statut === 'signee' ? 'Ce document est déjà signé.' : 'Cette demande de signature est terminée.')
      if (!(await verifierSession(tx, env.id, demande.sessionJeton, t0))) return refus('session', 'Vérifiez d’abord le code reçu par e-mail (session expirée).')
      if (demande.consentement !== true) return refus('consentement', 'Le consentement explicite est requis pour signer.')
      const champs = fusionnerChamps(env.champs as ChampSignature[], demande.champs)
      if (!champs) return refus('champs', 'La signature est obligatoire dans chaque champ « Signature ».')

      const cles = options.cles && 'clePrivee' in options.cles ? options.cles : await chargerCles(tx, options.cles)
      const ctx = demande.contexte
      const contact = await lireElement(tx, 'contacts', env.compteId)

      // Journal : champs remplis, consentement, signature.
      await journaliser(tx, env.id, { type: 'champs_remplis', contexte: ctx, details: { nombre: champs.length, types: typesChamps(champs) } }, t0)
      await journaliser(tx, env.id, { type: 'consentement', contexte: ctx }, t0)
      const tSignature = maintenant()
      await journaliser(tx, env.id, { type: 'signature', contexte: ctx }, tSignature)

      const r = await scellerEnveloppe(tx, dossier, {
        env,
        champs,
        signataires: [{ nom: env.signataireNom, email: env.signataireEmail, tel: texte(contact?.data.tel) }],
        contexte: ctx,
        tSignature,
        imprimeur,
        maintenant,
        cles,
      })
      return { ok: true, ...r, enveloppeId: env.id }
    })
  } finally {
    if (!imprimeurFourni) await imprimeur.fermer()
  }
}
