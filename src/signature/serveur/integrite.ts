/**
 * Vérification d'intégrité hebdomadaire (tâche « integrite » du worker, dimanche 4 h Paris) : pour chaque
 * enveloppe signée, recalcul de l'empreinte du PDF signé (= hashSigned), relecture de la signature PAdES, vérification
 * de la chaîne du journal ET des signatures de journal (exigence stricte), du sceau de preuve, puis cohérence des
 * ancrages. Résultat dans verifications_integrite ; écart → e-mail d'alerte à l'entreprise (modèle 'integrite') et
 * entrée 'verification_integrite' au journal des enveloppes concernées. Aucun écart n'est jamais masqué.
 */
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { enveloppes, verificationsIntegrite } from '@/schema'
import { prendreVerrouSync, type BaseSync } from '@/branchements/moteur-crm'
import { MARQUE_SIGN } from '@/signature/contrat-complet'
import { MARQUE } from '@/marque'
import { verifierAncrages } from '@/signature/serveur/ancrage'
import { certificatDeCle, dossierCles, FICHIER_CA_CERT, verifierSceau } from '@/signature/serveur/cles'
import { dateLisible } from '@/signature/serveur/contexte'
import { lireFichier, lireSection, mettreEnFileEmail } from '@/branchements/documents-crm'
import { journaliser, verifierChaineSignee } from '@/signature/serveur/journal'
import { verifierPdf } from '@/signature/serveur/verification'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export type TypeEcart = 'fichier_absent' | 'empreinte' | 'pdf' | 'chaine' | 'sceau' | 'ancrage'
export type Ecart = { type: TypeEcart; detail: string; enveloppeId?: string; preuveId?: string; ancrageId?: number }

export type OptionsIntegrite = {
  maintenant?: number
  /** Certificat(s) PEM de l'autorité de l'outil (sinon lu dans SIGN_DIR) : certificats personnels des signataires. */
  autoritesPem?: string[]
  source?: Record<string, string | undefined>
  /** Ne vérifier que ces enveloppes (tests) ; par défaut toutes les enveloppes signées. */
  enveloppeIds?: string[]
}

export type ResultatIntegrite = { id: number; enveloppesVerifiees: number; ecarts: Ecart[]; ok: boolean; emailActiviteId: string | null }

/** Certificat(s) PEM de l'autorité de l'outil (SIGN_DIR) : reconnaissance des certificats personnels des signataires. */
export async function autoritesConnues(options: Pick<OptionsIntegrite, 'autoritesPem' | 'source'> = {}): Promise<string[]> {
  if (options.autoritesPem) return options.autoritesPem
  try {
    return [await readFile(join(dossierCles(options.source ?? process.env), FICHIER_CA_CERT), 'utf8')]
  } catch {
    return []
  }
}

/** Vérifie une enveloppe signée ; renvoie ses écarts (vide = intègre). */
export async function verifierEnveloppe(base: BaseSync, dossier: string, env: typeof enveloppes.$inferSelect, autoritesPem: string[]): Promise<Ecart[]> {
  const ecarts: Ecart[] = []
  const commun = { enveloppeId: env.id, ...(env.preuveId ? { preuveId: env.preuveId } : {}) }
  if (!env.fichierSigneSha || !env.hashSigned) {
    ecarts.push({ ...commun, type: 'fichier_absent', detail: 'enveloppe signée sans PDF signé ni empreinte' })
  } else {
    const pdf = await lireFichier(dossier, env.fichierSigneSha)
    if (!pdf) ecarts.push({ ...commun, type: 'fichier_absent', detail: `PDF signé absent du stockage (${env.fichierSigneSha})` })
    else {
      const hash = createHash('sha256').update(pdf).digest('hex')
      if (hash !== env.hashSigned) ecarts.push({ ...commun, type: 'empreinte', detail: `empreinte du PDF signé ${hash} ≠ hashSigned ${env.hashSigned}` })
      const v = await verifierPdf(pdf, { base, autoritesPem })
      if (!v.integre || !v.signeParMarque) ecarts.push({ ...commun, type: 'pdf', detail: `signature PAdES : ${v.details.join(' ')}` })
    }
    if (env.seal && env.cleId) {
      const pem = await certificatDeCle(base, env.cleId)
      if (!pem) ecarts.push({ ...commun, type: 'sceau', detail: `clé de scellement inconnue : ${env.cleId}` })
      else if (!verifierSceau(pem, env.hashSigned, env.seal)) ecarts.push({ ...commun, type: 'sceau', detail: 'sceau RSA-PSS du dossier de preuve invalide' })
    } else ecarts.push({ ...commun, type: 'sceau', detail: 'sceau ou clé de scellement absents' })
  }
  const chaine = await verifierChaineSignee(base, env.id)
  if (!chaine.ok) ecarts.push({ ...commun, type: 'chaine', detail: `journal : ${chaine.motifs.join(' ; ')}` })
  return ecarts
}

/** Lance la vérification complète et l'enregistre (verifications_integrite) ; alerte si écart. */
export async function verifierIntegrite(base: BaseSync, dossier: string, options: OptionsIntegrite = {}): Promise<ResultatIntegrite> {
  const maintenant = options.maintenant ?? Date.now()
  const ca = await autoritesConnues(options)
  const toutes = await base.select().from(enveloppes).where(eq(enveloppes.statut, 'signee'))
  const liste = options.enveloppeIds ? toutes.filter((e) => options.enveloppeIds!.includes(e.id)) : toutes
  const ecarts: Ecart[] = []
  for (const env of liste) ecarts.push(...(await verifierEnveloppe(base, dossier, env, ca)))
  const ancrages = await verifierAncrages(base)
  for (const a of ancrages.ecarts) ecarts.push({ type: 'ancrage', detail: a.detail, ancrageId: a.ancrageId })
  const ok = !ecarts.length

  return base.transaction(async (tx) => {
    await prendreVerrouSync(tx)
    const [ligne] = await tx.insert(verificationsIntegrite).values({ le: new Date(maintenant), enveloppesVerifiees: liste.length, ecarts, ok }).returning({ id: verificationsIntegrite.id })
    let emailActiviteId: string | null = null
    if (!ok) {
      const parEnveloppe = new Map<string, Ecart[]>()
      for (const e of ecarts) if (e.enveloppeId) parEnveloppe.set(e.enveloppeId, [...(parEnveloppe.get(e.enveloppeId) ?? []), e])
      for (const [enveloppeId, liste] of parEnveloppe) {
        await journaliser(tx, enveloppeId, { type: 'verification_integrite', details: { ok: false, verificationId: ligne!.id, ecarts: liste.map((e) => `${e.type} : ${e.detail}`) } }, maintenant)
      }
      const entreprise = await lireSection(tx, 'entreprise')
      const email = typeof entreprise.email === 'string' ? entreprise.email.trim() : ''
      if (email) {
        emailActiviteId = await mettreEnFileEmail(
          tx,
          {
            cid: '',
            to: email,
            // ✏️ À REMPLACER : nom de l'outil = MARQUE.nomSign (src/marque.ts), ex. Exemple → ExempleSign ; entreprise par défaut = MARQUE.nom
            subject: `${MARQUE_SIGN} — ALERTE : ${ecarts.length} écart(s) d’intégrité détecté(s)`,
            body:
              `Bonjour,\n\nLa vérification d’intégrité ${MARQUE_SIGN} du ${dateLisible(maintenant)} (heure de Paris) a contrôlé ${liste.length} document(s) signé(s) et ${ancrages.verifies} ancrage(s). Écarts :\n\n` +
              ecarts.map((e) => `- ${e.preuveId ?? e.enveloppeId ?? (e.ancrageId !== undefined ? `ancrage n° ${e.ancrageId}` : 'journal')} · ${e.type} : ${e.detail}`).join('\n') +
              `\n\nÀ vérifier sans délai (sauvegardes, accès au serveur). Référence : vérification n° ${ligne!.id}.\n\n${(typeof entreprise.nom === 'string' && entreprise.nom.trim()) || MARQUE.nom}`,
            fichiers: [],
            modele: 'integrite',
            gabarit: {
              modele: 'integrite',
              details: [
                `Vérification du ${dateLisible(maintenant)} (heure de Paris) : ${liste.length} document(s) signé(s) et ${ancrages.verifies} ancrage(s) contrôlés.`,
                ...ecarts.map((e) => `${e.preuveId ?? e.enveloppeId ?? (e.ancrageId !== undefined ? `ancrage n° ${e.ancrageId}` : 'journal')} · ${e.type} : ${e.detail}`),
                `Référence : vérification n° ${ligne!.id}.`,
              ],
            },
          },
          maintenant,
        )
      }
    }
    return { id: ligne!.id, enveloppesVerifiees: liste.length, ecarts, ok, emailActiviteId }
  })
}
