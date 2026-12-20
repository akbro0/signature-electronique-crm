/**
 * Dossier de preuve COMPLET : lecture des données (enveloppe, signataires, journal signé, versions,
 * ancrage) → DossierPreuveComplet (composerDossierComplet, pur) → PDF « Dossier de preuve » (Chromium via
 * impression.ts, nom de l'outil MARQUE_SIGN, NIVEAU, MENTION_LEGALE) et ZIP (PDF signé, certificat, journal JSON, images des
 * signatures, dossier JSON, certificats). Les fichiers produits sont stockés en lecture seule (immuables) et conservés
 * PREUVE_CONSERVATION_ANS (10 ans) : la purge et les versions d'image ne les touchent jamais.
 */
import { X509Certificate } from 'node:crypto'
import { asc, desc, eq, gte } from 'drizzle-orm'
import { ancragesJournal, enveloppes, signataires } from '@/schema'
import { documentPdf, Imprimante } from '@/branchements/impression'
import { PREUVE_CONSERVATION_ANS } from '@/signature/contrat'
import type { DossierPreuveComplet, Signataire } from '@/signature/contrat-complet'
import { htmlCertificatPreuveComplet } from '@/signature/serveur/certificat'
import { certificatDeCle, empreinteCertificat } from '@/signature/serveur/cles'
import { lireElement, lireFichier, lireSection, stockerFichier, urlFichier } from '@/branchements/documents-crm'
import { lireJournalComplet } from '@/signature/serveur/journal'
import { compterPages } from '@/signature/serveur/pdf'
import { composerDossierComplet, type DonneesDossierComplet, type SignataireCharge } from '@/signature/serveur/preuve'
import type { Executeur, Imprimeur } from '@/signature/serveur/types'
import { listerVersions } from '@/signature/serveur/versions'
import { creerZip, type EntreeZip } from '@/signature/serveur/zip'
import { numeroDe } from '@/branchements/divers'
import { MARQUE } from '@/marque'

export { PREUVE_CONSERVATION_ANS }

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const aucuneRessource = async () => null

export class EnveloppeIntrouvable extends Error {
  constructor(id: string) {
    super(`Enveloppe introuvable : ${id}`)
    this.name = 'EnveloppeIntrouvable'
  }
}

/** Charge tout ce qu'il faut au dossier complet (sans fichiers). */
export async function chargerDonneesDossierComplet(ex: Executeur, enveloppeId: string): Promise<DonneesDossierComplet & { brut: typeof enveloppes.$inferSelect }> {
  const [env] = await ex.select().from(enveloppes).where(eq(enveloppes.id, enveloppeId)).limit(1)
  if (!env) throw new EnveloppeIntrouvable(enveloppeId)
  const lignes = await ex.select().from(signataires).where(eq(signataires.enveloppeId, enveloppeId)).orderBy(asc(signataires.ordre), asc(signataires.creeLe))
  // Enveloppe à signataire unique : le signataire est décrit par l'enveloppe elle-même.
  const liste: SignataireCharge[] = lignes.length
    ? lignes.map((s) => ({
        id: s.id,
        type: s.type as Signataire['type'],
        prenom: s.prenom,
        nom: s.nom,
        societe: s.societe ?? undefined,
        fonction: s.fonction ?? undefined,
        role: s.role ?? undefined,
        email: s.email,
        telephone: s.telephone ?? undefined,
        qualite: s.qualite ?? undefined,
        ordre: s.ordre ?? undefined,
        obligatoire: s.obligatoire,
        statut: s.statut as Signataire['statut'],
        imageSignatureSha: s.imageSignatureSha,
        certificatPem: s.certificatPem,
        certificatEmpreinte: s.certificatEmpreinte,
        hashSignature: s.hashSignature,
        signeLe: iso(s.signeLe),
        refuseLe: iso(s.refuseLe),
        motifRefus: s.motifRefus,
        commentaireRefus: s.commentaireRefus,
      }))
    : [
        {
          id: `${env.id}:signataire`,
          type: 'particulier',
          prenom: '',
          nom: env.signataireNom,
          email: env.signataireEmail,
          obligatoire: true,
          statut: env.statut === 'signee' ? 'signe' : env.statut === 'refusee' ? 'refuse' : env.ouvertLe ? 'ouvert' : 'en_attente',
          hashSignature: env.hashSigned,
          signeLe: iso(env.signeLe),
        },
      ]
  const certificats: DonneesDossierComplet['certificats'] = {}
  for (const s of liste) {
    if (!s.certificatPem) continue
    try {
      const c = new X509Certificate(s.certificatPem)
      certificats[s.id] = { sujet: c.subject.replace(/\n/g, ', '), empreinte: s.certificatEmpreinte ?? empreinteCertificat(s.certificatPem), delivreLe: new Date(new Date(c.validFrom).getTime() + 60_000).toISOString(), valideJusquAu: new Date(c.validTo).toISOString() }
    } catch {
      // certificat illisible : ignoré dans le dossier (l'intégrité hebdomadaire le signalera via le journal)
    }
  }
  const journal = await lireJournalComplet(ex, enveloppeId)
  const versions = (await listerVersions(ex, env.documentId)).map((v) => ({ id: v.id, version: v.version, versionPrecedente: v.versionPrecedente }))
  const scelle = [...journal].reverse().find((e) => e.type === 'scellement')
  const depuis = scelle ? new Date(scelle.le) : (env.signeLe ?? env.creeLe)
  const [ancrage] = await ex.select({ tete: ancragesJournal.tete, le: ancragesJournal.le }).from(ancragesJournal).where(gte(ancragesJournal.le, depuis)).orderBy(asc(ancragesJournal.id)).limit(1)
  const [dernierAncrage] = ancrage ? [ancrage] : await ex.select({ tete: ancragesJournal.tete, le: ancragesJournal.le }).from(ancragesJournal).orderBy(desc(ancragesJournal.id)).limit(1)
  return {
    brut: env,
    enveloppe: { id: env.id, preuveId: env.preuveId, hashOrig: env.hashOrig, hashSigned: env.hashSigned, seal: env.seal, cleId: env.cleId, creeLe: env.creeLe.toISOString(), signeLe: iso(env.signeLe), champs: (env.champs ?? []) as DonneesDossierComplet['enveloppe']['champs'] },
    signataires: liste,
    journal,
    versions,
    ancrage: dernierAncrage ? { tete: dernierAncrage.tete, le: dernierAncrage.le.toISOString() } : null,
    certificats,
  }
}

/** DossierPreuveComplet d'une enveloppe (sans produire de fichier). */
export async function construireDossierPreuveComplet(ex: Executeur, enveloppeId: string): Promise<DossierPreuveComplet> {
  return composerDossierComplet(await chargerDonneesDossierComplet(ex, enveloppeId))
}

export type OptionsDossierComplet = { imprimeur?: Imprimeur; maintenant?: number }

export type FichiersDossierComplet = {
  dossier: DossierPreuveComplet
  fichierDossierPdfSha: string
  fichierZipSha: string
  urls: { dossierPdf: string; zip: string }
  pieces: string[]
  conservationAns: number
}

/**
 * Produit le PDF « Dossier de preuve » et le ZIP complet, stockés immuables ; renvoie le dossier et les empreintes.
 * Appelé par scellement.ts après le scellement (dans sa transaction) ; les erreurs d'infrastructure (navigateur absent,
 * fichier manquant) sont levées.
 */
export async function produireDossierPreuveComplet(ex: Executeur, dossierStockage: string, enveloppeId: string, options: OptionsDossierComplet = {}): Promise<FichiersDossierComplet> {
  const maintenant = options.maintenant ?? Date.now()
  const imprimeurFourni = options.imprimeur
  const imprimeur: Imprimeur = imprimeurFourni ?? new Imprimante()
  try {
    const donnees = await chargerDonneesDossierComplet(ex, enveloppeId)
    const dossier = composerDossierComplet(donnees)
    const env = donnees.brut
    const doc = await lireElement(ex, 'docs', env.documentId)
    const entreprise = await lireSection(ex, 'entreprise')
    const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
    const nomEntreprise = texte(entreprise.nom) || texte(entreprise.raison) || MARQUE.nom
    const titre = texte(doc?.data.title) || 'Document'
    const ref = numeroDe(doc?.data)
    const id = dossier.document.identifiant
    const certificatPem = (env.cleId ? await certificatDeCle(ex, env.cleId) : null) ?? ''
    const empreinteCle = certificatPem ? empreinteCertificat(certificatPem) : ''

    const entrees: EntreeZip[] = []
    const pieces: string[] = []
    const ajouter = (nom: string, contenu: Buffer) => {
      entrees.push({ nom, contenu })
      pieces.push(nom)
    }
    if (env.fichierSigneSha) {
      const signe = await lireFichier(dossierStockage, env.fichierSigneSha)
      if (signe) ajouter(`${ref || titre}-signé.pdf`, signe)
    }
    if (env.fichierCertificatSha) {
      const certificat = await lireFichier(dossierStockage, env.fichierCertificatSha)
      if (certificat) ajouter(`${id}-certificat.pdf`, certificat)
    }
    for (const s of donnees.signataires) {
      if (!s.imageSignatureSha) continue
      const image = await lireFichier(dossierStockage, s.imageSignatureSha)
      if (image) ajouter(`signatures/${[s.prenom, s.nom].filter(Boolean).join('-').replace(/[^\p{L}\p{N}-]+/gu, '_') || s.id}.png`, image)
      if (s.certificatPem) ajouter(`certificats/${s.id}.pem`, Buffer.from(s.certificatPem, 'utf8'))
    }
    if (certificatPem) ajouter(`certificats/${env.cleId}.pem`, Buffer.from(certificatPem, 'utf8'))
    ajouter(`${id}-journal.json`, Buffer.from(JSON.stringify({ enveloppeId: env.id, journal: dossier.journal }, null, 2), 'utf8'))

    const pdf = await imprimeur.imprimer(await documentPdf(htmlCertificatPreuveComplet({ dossier, document: titre, reference: ref, entreprise: nomEntreprise, certificatPem, empreinteCle, pieces: [...pieces, `${id}-dossier-de-preuve.pdf`, `${id}-dossier.json`] }), 'Dossier de preuve'), aucuneRessource)
    const nomPdf = `${id}-dossier-de-preuve.pdf`
    const fichierDossierPdfSha = await stockerFichier(ex, dossierStockage, pdf, nomPdf, 'application/pdf', await compterPages(pdf), { immuable: true })
    ajouter(nomPdf, pdf)
    ajouter(`${id}-dossier.json`, Buffer.from(JSON.stringify({ ...dossier, conservationAns: PREUVE_CONSERVATION_ANS, produitLe: new Date(maintenant).toISOString() }, null, 2), 'utf8'))
    const zip = creerZip(entrees, new Date(maintenant))
    const fichierZipSha = await stockerFichier(ex, dossierStockage, zip, `${id}-dossier-de-preuve-complet.zip`, 'application/zip', undefined, { immuable: true })
    return { dossier, fichierDossierPdfSha, fichierZipSha, urls: { dossierPdf: urlFichier(fichierDossierPdfSha), zip: urlFichier(fichierZipSha) }, pieces, conservationAns: PREUVE_CONSERVATION_ANS }
  } finally {
    if (!imprimeurFourni) await imprimeur.fermer()
  }
}
