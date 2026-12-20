/**
 * Tâche « signature » du worker, après chaque lot reçu et toutes les 10 min (rattrapage) :
 * - documents `docs` avec sig.sentAt et sans sig.enveloppeId (devis, rapport, maintenance, document, annexe) dont le
 *   PDF est reçu : enveloppe créée, e-mail « Document à signer » mis en file (lien ESPACE_URL/signer/<jeton>),
 *   document réécrit (sig.enveloppeId, sig.lien) — le tout dans UNE transaction (idempotent : un document déjà
 *   pourvu d'une enveloppe active n'en reçoit jamais une seconde) ;
 * - enveloppes actives dont le document a perdu son `sig` (annulation dans le CRM) ou a disparu : annulées ;
 * - enveloppes expirées (quotidien et à chaque passage) : statut « expiree », document réécrit (sig.expire = true) ;
 * - rappels (sig.relance posé par le CRM, > sig.relanceTraitee) : nouveau jeton (l'ancien lien devient invalide), e-mail
 *   « Rappel : document à signer » mis en file, sig.relanceTraitee = sig.relance (idempotent).
 * Envois programmés : un document dont `sig.programmeLe` (ISO, lu par signatureProgrammee de src/branchements/divers.ts) est dans le futur
 *   est laissé de côté (ni enveloppe, ni e-mail) jusqu'à l'heure dite ; le bilan donne la prochaine échéance
 *   (`prochaineProgrammee`) pour que le worker relance la tâche à temps. Heure invalide ou retirée : part au passage suivant.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { elements } from '@/schema'
import { shaDepuisUrl } from '@/branchements/divers'
import { prendreVerrouSync, type BaseSync } from '@/branchements/moteur-crm'
import { signatureProgrammee } from '@/branchements/divers'
import { normaliserSignataires, signataireDepuisContact, signatairesANotifier } from '@/signature/regles/signataires'
import { enveloppesActives, expirer, annuler, lireEnveloppe, renouvelerJeton, FichierAbsent, NATURES_SIGNABLES, STATUTS_ACTIFS } from '@/signature/serveur/enveloppes'
import { fichierPresent, lireElement, reecrireDansTransaction } from '@/branchements/documents-crm'
import { creerEnveloppeMulti, envoyerLienSignature, lireSignataires, renouvelerJetonSignataire, signataireVirtuel, versSignataire, lienSignature } from '@/signature/serveur/signataires'
import { enveloppes } from '@/schema'
import { journal, journalErreur } from './journal'

export const FILE_SIGNATURE = 'signature'
/** Rattrapage toutes les 10 min ; l'expiration des liens (quotidienne par nature) est vérifiée à chaque passage. */
export const CRON_SIGNATURE = '*/10 * * * *'

export type OptionsSignature = {
  /** Adresse publique de l'espace client (ESPACE_URL) ; sans elle, aucune demande n'est créée. */
  espaceUrl?: string
  maintenant?: () => number
  /** Tests (base partagée) : documents pris en compte. */
  retenir?: (docId: string) => boolean
}
export type BilanSignature = {
  creees: string[]
  relancees: string[]
  enAttente: string[]
  annulees: string[]
  expirees: string[]
  erreurs: string[]
  /** Documents dont la demande est programmée plus tard (sig.programmeLe dans le futur). */
  programmees: string[]
  /** Échéance (ms) de la prochaine demande programmée ; null s'il n'y en a pas. */
  prochaineProgrammee: number | null
}

const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const objet = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

export { lienSignature }

/** Documents en attente d'enveloppe : sig.sentAt présent, sig.enveloppeId absent, nature signable, non supprimés. */
async function docsEnAttente(base: BaseSync): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const lignes = await base
    .select({ id: elements.id, data: elements.data })
    .from(elements)
    .where(
      and(
        eq(elements.collection, 'docs'),
        isNull(elements.supprimeLe),
        sql`coalesce(${elements.data}->'sig'->>'sentAt', '') <> ''`,
        sql`${elements.data}->'sig'->>'enveloppeId' is null`,
        sql`${elements.data}->>'status' = 'envoyé'`,
      ),
    )
  return lignes.map((l) => ({ id: l.id, data: objet(l.data) ?? {} })).filter((d) => NATURES_SIGNABLES.has(texte(d.data.kind)))
}

async function creerDemande(base: BaseSync, dossier: string, docId: string, espaceUrl: string, maintenant: number): Promise<'creee' | 'attente' | 'ignoree' | { programmeeLe: number }> {
  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    const doc = await lireElement(tx, 'docs', docId)
    const sig = objet(doc?.data.sig)
    if (!doc || !sig || !texte(sig.sentAt) || sig.enveloppeId) return 'ignoree'
    const prevu = signatureProgrammee(doc.data) // relu dans la transaction : programmation posée entre-temps
    if (prevu !== null && prevu > maintenant) return { programmeeLe: prevu }
    if ((await enveloppesActives(tx, docId)).length) return 'ignoree' // déjà en cours (réécriture du doc perdue) : jamais deux
    const sha = shaDepuisUrl(doc.data.url)
    if (!sha || !(await fichierPresent(dossier, sha))) return 'attente'
    const contact = await lireElement(tx, 'contacts', texte(doc.data.cid))
    // Signataires saisis dans le CRM (doc.sig.signataires[]), sinon un seul depuis le contact (comme avant).
    const secours = signataireDepuisContact(contact?.data, { email: texte(sig.email) })
    const signataires = normaliserSignataires(sig.signataires, secours)
    if (!signataires.length) return 'ignoree'
    const champs = Array.isArray(sig.fields) ? (sig.fields as never[]) : []
    const message = texte(sig.message)
    let cree
    try {
      cree = await creerEnveloppeMulti(tx, dossier, { documentId: docId, compteId: texte(doc.data.cid), signataires, champs, message, fichierOrigSha: sha }, maintenant)
    } catch (e) {
      if (e instanceof FichierAbsent) return 'attente'
      throw e
    }
    // Un e-mail « à signer » par signataire à prévenir maintenant (ordre séquentiel : le suivant après la signature du précédent).
    const env = { compteId: texte(doc.data.cid), documentId: docId, message }
    for (const { signataire, jeton } of cree.signataires) {
      if (jeton) await envoyerLienSignature(tx, env, signataire, jeton, cree.expireLe, espaceUrl, {}, maintenant)
    }
    // sig.lien : page de signature sans le jeton (seul le signataire reçoit le lien complet, par e-mail).
    // sig.signataires : identifiants et statuts du serveur (progression dans le CRM) ; sig.email : premier signataire.
    const premier = cree.signataires[0]!.signataire
    await reecrireDansTransaction(
      tx,
      'docs',
      docId,
      { sig: { ...sig, enveloppeId: cree.enveloppeId, email: texte(sig.email) || premier.email, lien: `${espaceUrl.replace(/\/+$/, '')}/signer`, expireLe: cree.expireLe.toISOString(), signataires: cree.signataires.map((x) => versSignataire(x.signataire)) } },
      maintenant,
    )
    return 'creee'
  })
}

/** Documents dont le CRM demande un rappel : sig.relance (horodatage) supérieur à sig.relanceTraitee. */
async function docsARelancer(base: BaseSync): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const lignes = await base
    .select({ id: elements.id, data: elements.data })
    .from(elements)
    .where(
      and(
        eq(elements.collection, 'docs'),
        isNull(elements.supprimeLe),
        sql`coalesce(${elements.data}->'sig'->>'enveloppeId', '') <> ''`,
        sql`coalesce((${elements.data}->'sig'->>'relance')::numeric, 0) > coalesce((${elements.data}->'sig'->>'relanceTraitee')::numeric, 0)`,
      ),
    )
  return lignes.map((l) => ({ id: l.id, data: objet(l.data) ?? {} }))
}

/** Rappel d'un document : nouveau lien par e-mail si l'enveloppe est encore active ; la relance est marquée traitée dans tous les cas. */
async function relancer(base: BaseSync, docId: string, espaceUrl: string, maintenant: number): Promise<'relancee' | 'ignoree'> {
  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    const doc = await lireElement(tx, 'docs', docId)
    const sig = objet(doc?.data.sig)
    if (!doc || !sig || typeof sig.relance !== 'number') return 'ignoree'
    const traitee = { sig: { ...sig, relanceTraitee: sig.relance } }
    const e = await lireEnveloppe(tx, texte(sig.enveloppeId))
    if (!e || texte(doc.data.status) !== 'envoyé') {
      await reecrireDansTransaction(tx, 'docs', docId, traitee, maintenant)
      return 'ignoree'
    }
    // Relance PAR signataire (ceux qui n'ont pas signé et dont c'est le tour) ; enveloppe à signataire unique : comme avant.
    const lignes = await lireSignataires(tx, e.id)
    let relances = 0
    if (lignes.length) {
      for (const s of signatairesANotifier(lignes)) {
        const r = await renouvelerJetonSignataire(tx, e, s, 'relance', maintenant)
        if (!r) continue
        await envoyerLienSignature(tx, e, s, r.jeton, r.expireLe, espaceUrl, { relance: true }, maintenant)
        relances++
      }
    } else {
      const renouvele = await renouvelerJeton(tx, e.id, maintenant)
      if (renouvele) {
        await envoyerLienSignature(tx, e, signataireVirtuel(e), renouvele.jeton, renouvele.expireLe, espaceUrl, { relance: true }, maintenant)
        relances++
      }
    }
    await reecrireDansTransaction(tx, 'docs', docId, traitee, maintenant)
    return relances ? 'relancee' : 'ignoree'
  })
}

/** Enveloppes actives dont le document n'est plus en signature (sig effacé, autre enveloppe, document supprimé). */
async function annulerOrphelines(base: BaseSync, maintenant: number, retenir?: (docId: string) => boolean): Promise<string[]> {
  const actives = await base.select().from(enveloppes).where(inArray(enveloppes.statut, STATUTS_ACTIFS))
  const faites: string[] = []
  for (const e of actives) {
    if (retenir && !retenir(e.documentId)) continue
    const doc = await lireElement(base, 'docs', e.documentId)
    const sig = objet(doc?.data.sig)
    const encoreEnCours = !!doc && !!sig && texte(sig.enveloppeId) === e.id && texte(doc.data.status) === 'envoyé'
    if (encoreEnCours) continue
    if (doc && sig && !sig.enveloppeId) continue // pas encore traitée (la demande sera créée au passage suivant)
    const motif = !doc ? 'document supprimé' : !sig ? 'annulation par l’émetteur' : 'document retiré de la signature'
    if (await base.transaction((tx) => annuler(tx, e.id, motif, maintenant))) faites.push(e.id)
  }
  return faites
}

/** Enveloppes expirées → statut « expiree » et document réécrit (sig.expire = true). */
async function expirerEnveloppes(base: BaseSync, maintenant: number, retenir?: (docId: string) => boolean): Promise<string[]> {
  const faites: string[] = []
  for (const e of await base.transaction((tx) => expirer(tx, maintenant, retenir))) {
    faites.push(e.id)
    await base.transaction(async (tx) => {
      await prendreVerrouSync(tx)
      const doc = await lireElement(tx, 'docs', e.documentId)
      const sig = objet(doc?.data.sig)
      if (doc && sig && texte(sig.enveloppeId) === e.id) await reecrireDansTransaction(tx, 'docs', e.documentId, { sig: { ...sig, expire: true } }, maintenant)
    })
  }
  return faites
}

export async function executerSignature(base: BaseSync, dossier: string, options: OptionsSignature = {}): Promise<BilanSignature> {
  const maintenant = options.maintenant ?? Date.now
  const bilan: BilanSignature = { creees: [], relancees: [], enAttente: [], annulees: [], expirees: [], erreurs: [], programmees: [], prochaineProgrammee: null }
  const espaceUrl = options.espaceUrl ?? process.env.ESPACE_URL ?? ''
  const programmer = (id: string, quand: number) => {
    if (!bilan.programmees.includes(id)) bilan.programmees.push(id)
    bilan.prochaineProgrammee = bilan.prochaineProgrammee === null ? quand : Math.min(bilan.prochaineProgrammee, quand)
  }
  // Envois programmés : laissés de côté jusqu'à l'heure prévue (ni enveloppe, ni e-mail).
  const t0 = maintenant()
  const docs = (await docsEnAttente(base)).filter((d) => {
    if (options.retenir && !options.retenir(d.id)) return false
    const prevu = signatureProgrammee(d.data)
    if (prevu !== null && prevu > t0) {
      programmer(d.id, prevu)
      return false
    }
    return true
  })
  if (docs.length && !espaceUrl) bilan.erreurs.push('ESPACE_URL absente : aucune demande de signature ne peut être envoyée.')
  else {
    for (const d of docs) {
      try {
        const r = await creerDemande(base, dossier, d.id, espaceUrl, maintenant())
        if (r === 'creee') bilan.creees.push(d.id)
        else if (r === 'attente') bilan.enAttente.push(d.id)
        else if (typeof r === 'object') programmer(d.id, r.programmeeLe)
      } catch (e) {
        bilan.erreurs.push(`Document ${d.id} : ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
  const rappels = (await docsARelancer(base)).filter((d) => !options.retenir || options.retenir(d.id))
  if (rappels.length && !espaceUrl) bilan.erreurs.push('ESPACE_URL absente : aucun rappel de signature ne peut être envoyé.')
  else {
    for (const d of rappels) {
      try {
        if ((await relancer(base, d.id, espaceUrl, maintenant())) === 'relancee') bilan.relancees.push(d.id)
      } catch (e) {
        bilan.erreurs.push(`Rappel ${d.id} : ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
  bilan.annulees = await annulerOrphelines(base, maintenant(), options.retenir)
  bilan.expirees = await expirerEnveloppes(base, maintenant(), options.retenir)
  return bilan
}

/** Exécution par le worker, avec journal ; renvoie l'échéance (ms) de la prochaine demande programmée, null s'il n'y en a pas. */
export async function executerTacheSignature(base: BaseSync, dossier: string, options: OptionsSignature = {}): Promise<number | null> {
  const b = await executerSignature(base, dossier, options)
  if (b.creees.length) journal(`Signature : ${b.creees.length} demande(s) envoyée(s).`)
  if (b.relancees.length) journal(`Signature : ${b.relancees.length} rappel(s) envoyé(s) (nouveau lien).`)
  if (b.enAttente.length) journal(`Signature : ${b.enAttente.length} document(s) en attente de leur PDF.`)
  if (b.annulees.length) journal(`Signature : ${b.annulees.length} demande(s) annulée(s).`)
  if (b.expirees.length) journal(`Signature : ${b.expirees.length} lien(s) expiré(s).`)
  for (const e of b.erreurs) journalErreur('Signature', e)
  return b.prochaineProgrammee
}
