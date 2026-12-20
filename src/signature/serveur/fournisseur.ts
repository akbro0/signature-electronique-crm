/**
 * Interface prestataire (contrat FournisseurSignature) : `interne` est la seule implémentation (moteur maison) ;
 * `prestataire` est un emplacement DÉSACTIVÉ (choix de conception : moteur 100 % intégré, aucun tiers).
 */
import { shaDepuisUrl } from '@/branchements/divers'
import type { BaseSync } from '@/branchements/moteur-crm'
import type { ChampSignature, FournisseurSignature, StatutEnveloppe } from '@/signature/contrat'
import { lireElement } from '@/branchements/documents-crm'
import { annuler, creerEnveloppe, lireEnveloppe } from '@/signature/serveur/enveloppes'

export class FournisseurInterne implements FournisseurSignature {
  readonly nom = 'interne' as const
  constructor(
    private readonly base: BaseSync,
    private readonly dossier: string,
  ) {}

  /** Crée l'enveloppe du document `docs` (fichier PDF déjà reçu). Le jeton est perdu ici : passer par le worker pour l'e-mail. */
  async creerEnveloppe(entree: { documentId: string; signataire: { nom: string; email: string }; champs: ChampSignature[]; message: string }): Promise<{ enveloppeId: string }> {
    const doc = await lireElement(this.base, 'docs', entree.documentId)
    if (!doc) throw new Error('Document introuvable.')
    const sha = shaDepuisUrl(doc.data.url)
    if (!sha) throw new Error('Le document n’a pas encore de fichier PDF.')
    const { enveloppeId } = await this.base.transaction((tx) =>
      creerEnveloppe(tx, this.dossier, { ...entree, compteId: String(doc.data.cid ?? ''), fichierOrigSha: sha }),
    )
    return { enveloppeId }
  }

  async annuler(enveloppeId: string): Promise<void> {
    await this.base.transaction((tx) => annuler(tx, enveloppeId))
  }

  async statut(enveloppeId: string): Promise<StatutEnveloppe> {
    const e = await lireEnveloppe(this.base, enveloppeId)
    if (!e) throw new Error('Enveloppe introuvable.')
    return e.statut as StatutEnveloppe
  }
}

export class PrestataireDesactive extends Error {
  constructor() {
    super('Prestataire de signature désactivé')
    this.name = 'PrestataireDesactive'
  }
}

/** Emplacement : toute méthode lève « Prestataire de signature désactivé ». */
export class FournisseurPrestataire implements FournisseurSignature {
  readonly nom = 'prestataire' as const
  async creerEnveloppe(): Promise<{ enveloppeId: string }> {
    throw new PrestataireDesactive()
  }
  async annuler(): Promise<void> {
    throw new PrestataireDesactive()
  }
  async statut(): Promise<StatutEnveloppe> {
    throw new PrestataireDesactive()
  }
}

export function fournisseurSignature(nom: FournisseurSignature['nom'], base: BaseSync, dossier: string): FournisseurSignature {
  return nom === 'interne' ? new FournisseurInterne(base, dossier) : new FournisseurPrestataire()
}
