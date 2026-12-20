/**
 * Ancrage quotidien du journal de preuve (tâche « ancrage » du worker, 23 h 30 Paris) : la tête du journal
 * (empreinte de la dernière entrée toutes enveloppes + nombre d'entrées) est signée par la clé journal, écrite dans
 * ancrages_journal (ajout seul), déposée dans le stockage sous forme de fichier texte scellé (immuable) et rangée dans
 * la Documentation du CRM (« DOSSIER_JOURNAL_PREUVE / AAAA-MM », ex. « ExempleSign — Journal de preuve / 2026-11 ») — uniquement s'il y a eu des événements
 * depuis l'ancrage précédent. Pas d'e-mail quotidien : le 1er et le 15 de chaque mois (tâche « ancrage-recap », 7 h
 * Paris), un e-mail récapitule les ancrages de la période écoulée (recapitulerAncrages, modèle 'ancrage').
 * Une troncature du journal (suppression des dernières entrées) devient ainsi détectable : l'empreinte ancrée doit
 * toujours exister dans le journal et le nombre d'entrées ne peut que croître (verifierAncrages).
 * Horodatage : serveur de l'outil (horloge NTP), sans tiers.
 */
import { and, asc, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm'
import { ancragesJournal, elements, evenementsPreuve, fichiers } from '@/schema'
import { prendreVerrouSync, type BaseSync } from '@/branchements/moteur-crm'
import { MARQUE_SIGN } from '@/signature/contrat-complet'
import { MARQUE } from '@/marque'
import { certificatDeCle, chargerCleJournal, signerJournal, verifierSignatureJournal, type Cles, type OptionsCles } from '@/signature/serveur/cles'
import { dateLisible, jourParis } from '@/signature/serveur/contexte'
import { lireSection, mettreEnFileEmail, stockerFichier, urlFichier, type PieceEmail } from '@/branchements/documents-crm'
import { DOSSIER_JOURNAL_PREUVE, rangerDansDocumentation } from '@/branchements/documentation-crm'
import { canonique, journaliser, sha256Hex, teteJournal } from '@/signature/serveur/journal'
import type { Executeur } from '@/signature/serveur/types'

export type Ancrage = typeof ancragesJournal.$inferSelect

export type OptionsAncrage = {
  maintenant?: number
  cleJournal?: Cles
  cles?: OptionsCles
  /** Tests (base partagée) : n'inscrire l'entrée 'ancrage' qu'au journal de ces enveloppes ; la tête ancrée reste globale. */
  seulement?: string[]
  /** Nom du dossier racine dans la Documentation (tests). */
  dossierDocumentation?: string
}

export type ResultatAncrage =
  | { fait: true; ancrage: Ancrage; nouvellesEntrees: number; enveloppes: number; documentationId: string }
  | { fait: false; raison: 'journal_vide' | 'rien_de_nouveau' }

/** Empreinte signée d'un ancrage : sha256 du JSON canonique { le, nombreEntrees, tete }. */
export const empreinteAncrage = (a: { tete: string; nombreEntrees: number; le: Date | string }): string =>
  sha256Hex(canonique({ tete: a.tete, nombreEntrees: a.nombreEntrees, le: typeof a.le === 'string' ? a.le : a.le.toISOString() }))

export async function dernierAncrage(ex: Executeur): Promise<Ancrage | null> {
  const [a] = await ex.select().from(ancragesJournal).orderBy(sql`${ancragesJournal.id} desc`).limit(1)
  return a ?? null
}

/** Texte du fichier d'ancrage déposé dans le stockage (lisible sans outil). */
export function texteAncrage(a: { tete: string; nombreEntrees: number; le: Date; signature: string; cleJournalId: string; nouvellesEntrees: number; precedent: Ancrage | null }): string {
  return [
    // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
    `${MARQUE_SIGN} — ancrage du journal de preuve`,
    `Date : ${dateLisible(a.le.getTime())} (heure de Paris) · ${a.le.toISOString()} · horodatage : serveur ${MARQUE_SIGN} (horloge NTP)`,
    `Tête du journal (SHA-256 de la dernière entrée) : ${a.tete}`,
    `Nombre d’entrées du journal : ${a.nombreEntrees}`,
    `Nouvelles entrées depuis l’ancrage précédent : ${a.nouvellesEntrees}`,
    a.precedent ? `Ancrage précédent : ${a.precedent.tete} (${a.precedent.le.toISOString()}, ${a.precedent.nombreEntrees} entrées)` : 'Ancrage précédent : aucun (premier ancrage)',
    `Empreinte de l’ancrage (SHA-256 du JSON canonique { le, nombreEntrees, tete }) : ${empreinteAncrage(a)}`,
    `Clé journal : ${a.cleJournalId}`,
    `Signature de l’empreinte (RSA-PSS · SHA-256, base64) : ${a.signature}`,
    'Vérification : recalculer l’empreinte, puis vérifier la signature avec le certificat public de la clé journal (table cles_signature).',
    '',
  ].join('\n')
}

/**
 * Ancre la tête du journal si de nouvelles entrées existent depuis l'ancrage précédent. Lève ClesAbsentes si aucune clé
 * journal n'est disponible (l'ancrage n'est jamais écrit sans signature).
 */
export async function ancrerJournal(base: BaseSync, dossier: string, options: OptionsAncrage = {}): Promise<ResultatAncrage> {
  const maintenant = options.maintenant ?? Date.now()
  const tete = await teteJournal(base)
  if (!tete.nombreEntrees) return { fait: false, raison: 'journal_vide' }
  const precedent = await dernierAncrage(base)
  if (precedent && precedent.tete === tete.tete && precedent.nombreEntrees === tete.nombreEntrees) return { fait: false, raison: 'rien_de_nouveau' }
  // Événements depuis l'ancrage précédent (par identifiant croissant), hors entrées 'ancrage' elles-mêmes :
  // sans activité réelle, pas de nouvel ancrage ni d'e-mail.
  const depuis = precedent ? await base.select({ id: evenementsPreuve.id }).from(evenementsPreuve).where(eq(evenementsPreuve.empreinte, precedent.tete)).limit(1) : []
  const idDepuis = depuis[0]?.id ?? 0
  const nouvelles = and(gt(evenementsPreuve.id, idDepuis), ne(evenementsPreuve.type, 'ancrage'))
  const [compte] = await base.select({ n: sql<number>`count(*)::int` }).from(evenementsPreuve).where(nouvelles)
  const nouvellesEntrees = compte?.n ?? 0
  if (!nouvellesEntrees) return { fait: false, raison: 'rien_de_nouveau' }
  const toutes = await base.selectDistinct({ enveloppeId: evenementsPreuve.enveloppeId }).from(evenementsPreuve).where(nouvelles).orderBy(asc(evenementsPreuve.enveloppeId))
  const concernees = options.seulement ? toutes.filter((c) => options.seulement!.includes(c.enveloppeId)) : toutes
  const cle = options.cleJournal ?? (await chargerCleJournal(base, options.cles))
  const le = new Date(maintenant)
  const signature = signerJournal(cle, empreinteAncrage({ tete: tete.tete, nombreEntrees: tete.nombreEntrees, le }))

  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    const texte = texteAncrage({ tete: tete.tete, nombreEntrees: tete.nombreEntrees, le, signature, cleJournalId: cle.keyId, nouvellesEntrees, precedent })
    const nomFichier = `ancrage-journal-${jourParis(maintenant)}-${tete.tete.slice(0, 8)}.txt`
    const octets = Buffer.from(texte, 'utf8')
    const fichierSha = await stockerFichier(tx, dossier, octets, nomFichier, 'text/plain', undefined, { immuable: true })
    // Rangement du fichier scellé dans la Documentation du CRM (« Ancrage du JJ/MM/AAAA.txt »), sans e-mail quotidien.
    const rangement = await rangerDansDocumentation(
      tx,
      { url: urlFichier(fichierSha), nom: `Ancrage du ${dateFr(jourParis(maintenant))}.txt`, taille: octets.byteLength, desc: `Ancrage du journal de preuve ${MARQUE_SIGN} : tête ${tete.tete}, ${tete.nombreEntrees} entrées.` },
      maintenant,
      options.dossierDocumentation,
    )
    const [ancrage] = await tx
      .insert(ancragesJournal)
      .values({ le, tete: tete.tete, nombreEntrees: tete.nombreEntrees, fichierSha, emailActiviteId: null, signature, cleJournalId: cle.keyId })
      .returning()
    for (const c of concernees) {
      await journaliser(tx, c.enveloppeId, { type: 'ancrage', details: { tete: tete.tete, nombreEntrees: tete.nombreEntrees, le: le.toISOString(), cleJournalId: cle.keyId, fichier: nomFichier } }, maintenant, { cleJournal: cle })
    }
    return { fait: true, ancrage: ancrage!, nouvellesEntrees, enveloppes: concernees.length, documentationId: rangement.fichierId }
  })
}

/** 'AAAA-MM-JJ' → 'JJ/MM/AAAA'. */
const dateFr = (jour: string): string => jour.split('-').reverse().join('/')
/** 'AAAA-MM-JJ' décalé de `n` jours (calendrier, sans fuseau). */
const decalerJour = (jour: string, n: number): string => {
  const [y, m, d] = jour.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10)
}
/** Début de la période close par un récapitulatif du jour `jour` (sans récapitulatif précédent) : le 1er si l'on est le 15 ou après, sinon le 15 du mois précédent. */
const debutTheorique = (jour: string): string => (Number(jour.slice(8, 10)) >= 15 ? `${jour.slice(0, 8)}01` : `${decalerJour(`${jour.slice(0, 8)}01`, -1).slice(0, 8)}15`)
/** Empreinte abrégée « 9b1e4c7a…d20f ». */
const abregee = (h: string): string => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-4)}` : h)

/** Période couverte par un récapitulatif, enregistrée dans son activité (champ recapAncrages). */
export type RecapAncrages = { du: string; au: string; jusqua: number }
export type OptionsRecap = {
  maintenant?: number
  /** Tests (base partagée) : ne récapituler que ces ancrages. */
  seulementAncrages?: number[]
}
export type ResultatRecap =
  | { fait: true; emailActiviteId: string; ancrages: Ancrage[]; periode: RecapAncrages; lignes: string[] }
  | { fait: false; raison: 'aucun_ancrage' | 'sans_adresse' }

/** Dernier récapitulatif mis en file (activité portant recapAncrages, même supprimée ensuite). */
async function dernierRecap(ex: Executeur): Promise<RecapAncrages | null> {
  const [l] = await ex
    .select({ r: sql<RecapAncrages>`${elements.data}->'recapAncrages'` })
    .from(elements)
    .where(and(eq(elements.collection, 'activities'), sql`${elements.data} ? 'recapAncrages'`))
    .orderBy(sql`(${elements.data}->'recapAncrages'->>'jusqua')::bigint desc`)
    .limit(1)
  return l?.r ?? null
}

/**
 * Récapitulatif des ancrages (1er et 15 de chaque mois, 7 h Paris, tâche « ancrage-recap ») : un e-mail à l'entreprise
 * (modèle 'ancrage') listant les ancrages depuis le récapitulatif précédent — date, nombre d'entrées, tête abrégée —,
 * fichiers scellés joints. Aucun ancrage sur la période : pas d'e-mail.
 */
export async function recapitulerAncrages(base: BaseSync, options: OptionsRecap = {}): Promise<ResultatRecap> {
  const maintenant = options.maintenant ?? Date.now()
  const jour = jourParis(maintenant)
  const au = decalerJour(jour, -1)
  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    const precedent = await dernierRecap(tx)
    const du = precedent ? decalerJour(precedent.au, 1) : debutTheorique(jour)
    const conditions = [lte(ancragesJournal.le, new Date(maintenant))]
    if (precedent) conditions.push(gt(ancragesJournal.id, Number(precedent.jusqua) || 0))
    if (options.seulementAncrages) conditions.push(inArray(ancragesJournal.id, options.seulementAncrages.length ? options.seulementAncrages : [-1]))
    let liste = await tx.select().from(ancragesJournal).where(and(...conditions)).orderBy(asc(ancragesJournal.id))
    if (!precedent) liste = liste.filter((a) => jourParis(a.le.getTime()) >= du)
    if (!liste.length) return { fait: false, raison: 'aucun_ancrage' }
    const entreprise = await lireSection(tx, 'entreprise')
    const email = typeof entreprise.email === 'string' ? entreprise.email.trim() : ''
    if (!email) return { fait: false, raison: 'sans_adresse' }
    // ✏️ À REMPLACER : nom de l'entreprise par défaut = MARQUE.nom (src/marque.ts), ex. Exemple
    const nomEntreprise = (typeof entreprise.nom === 'string' && entreprise.nom.trim()) || MARQUE.nom
    const shas = liste.map((a) => a.fichierSha).filter((x): x is string => !!x)
    const tailles = new Map((shas.length ? await tx.select({ sha: fichiers.sha256, taille: fichiers.taille }).from(fichiers).where(inArray(fichiers.sha256, shas)) : []).map((f) => [f.sha, f.taille]))
    const lignes = liste.map((a) => `${dateFr(jourParis(a.le.getTime()))} · ${a.nombreEntrees} entrée(s) · tête ${abregee(a.tete)}`)
    const pieces: PieceEmail[] = liste
      .filter((a) => a.fichierSha && tailles.has(a.fichierSha))
      .map((a) => ({ nom: `Ancrage du ${dateFr(jourParis(a.le.getTime()))}.txt`, url: urlFichier(a.fichierSha!), taille: tailles.get(a.fichierSha!)! }))
    const periode: RecapAncrages = { du, au, jusqua: liste[liste.length - 1]!.id }
    const emailActiviteId = await mettreEnFileEmail(
      tx,
      {
        cid: '',
        to: email,
        // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign
        subject: `${MARQUE_SIGN} — récapitulatif des ancrages du ${dateFr(du)} au ${dateFr(au)}`,
        body:
          `Bonjour,\n\nRécapitulatif des ancrages du journal de preuve ${MARQUE_SIGN} du ${dateFr(du)} au ${dateFr(au)} (${liste.length} ancrage(s)) :\n\n` +
          `${lignes.join('\n')}\n\nLes fichiers d’ancrage scellés sont joints et rangés dans la Documentation du CRM (dossier « ${DOSSIER_JOURNAL_PREUVE} »). ` +
          `Conservez cet e-mail : il atteste de l’état du journal à ces dates.\n\n${nomEntreprise}`,
        fichiers: pieces,
        modele: 'ancrage',
        gabarit: { modele: 'ancrage', details: lignes },
        donnees: { recapAncrages: periode },
      },
      maintenant,
    )
    return { fait: true, emailActiviteId, ancrages: liste, periode, lignes }
  })
}

export type EcartAncrage = { ancrageId: number; detail: string }

/** Cohérence des ancrages : signature valide (clé connue, même révoquée), tête présente dans le journal, nombre croissant. */
export async function verifierAncrages(ex: Executeur): Promise<{ ok: boolean; verifies: number; ecarts: EcartAncrage[] }> {
  const liste = await ex.select().from(ancragesJournal).orderBy(asc(ancragesJournal.id))
  const ecarts: EcartAncrage[] = []
  const certificats = new Map<string, string | null>()
  let precedent = 0
  for (const a of liste) {
    if (!certificats.has(a.cleJournalId)) certificats.set(a.cleJournalId, await certificatDeCle(ex, a.cleJournalId))
    const pem = certificats.get(a.cleJournalId)
    if (!pem) ecarts.push({ ancrageId: a.id, detail: `clé journal inconnue : ${a.cleJournalId}` })
    else if (!verifierSignatureJournal(pem, empreinteAncrage(a), a.signature)) ecarts.push({ ancrageId: a.id, detail: 'signature de l’ancrage invalide' })
    const [entree] = await ex.select({ id: evenementsPreuve.id }).from(evenementsPreuve).where(eq(evenementsPreuve.empreinte, a.tete)).limit(1)
    if (!entree) ecarts.push({ ancrageId: a.id, detail: `tête ancrée absente du journal : ${a.tete} (journal tronqué ou réécrit)` })
    if (a.nombreEntrees < precedent) ecarts.push({ ancrageId: a.id, detail: `nombre d’entrées en baisse : ${a.nombreEntrees} après ${precedent}` })
    precedent = a.nombreEntrees
  }
  const tete = await teteJournal(ex)
  if (precedent > tete.nombreEntrees) ecarts.push({ ancrageId: liste[liste.length - 1]!.id, detail: `le journal compte ${tete.nombreEntrees} entrées, moins que le dernier ancrage (${precedent})` })
  return { ok: !ecarts.length, verifies: liste.length, ecarts }
}
