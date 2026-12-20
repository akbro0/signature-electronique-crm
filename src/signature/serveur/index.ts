/**
 * API serveur de la signature électronique intégrée (scellement et preuve).
 * Utilisée par les routes /api/signature/*, la page /verifier et le worker (exemples/worker/signature.ts).
 *
 * Parcours du signataire à signataire unique (routes) :
 *   lireParJeton(base, jeton)                      → enveloppe (ou raison : introuvable / expiree / terminee)
 *   marquerOuverte(base, enveloppeId, contexte)    → journal « ouverture » (une fois)
 *   marquerLectureComplete(base, enveloppeId, ctx) → journal « lecture_complete »
 *   creerCode(base, enveloppeId, contexte)         → { code } EN CLAIR une seule fois : à envoyer par e-mail (mettreEnFileEmail n'est pas
 *                                                    utilisé ici : la route envoie le code via une activité mailauto ou l'envoi direct de son choix)
 *   verifierCode(base, enveloppeId, code, ctx)     → { ok, sessionJeton } (5 essais, 10 min)
 *   signer(base, dossier, { enveloppeId, champs, consentement, sessionJeton, contexte }) → { ok, preuve, fichierSigneSha }
 *   refuser(base, enveloppeId, contexte, motif)
 *   verifierPdf(octets, { base })                  → { signeParMarque, integre, keyId, preuveId, signeLe, details }
 * Toutes les fonctions acceptent la base ou une transaction (Executeur).
 */
export type { Contexte, Executeur, Imprimeur } from '@/signature/serveur/types'
export { chargerCles, dossierCles, cheminP12, sceller, verifierSceau, empreinteCertificat, ouvrirP12, ClesAbsentes, ALG_PREUVE, ALGORITHME_CLE, type Cles, type OptionsCles } from '@/signature/serveur/cles'
export { genererAutorite, genererCleScellement, identifiantCle, installerCleScellement, lireAutorite, ecrireAutorite, preparerCles, type Autorite, type CleScellement } from '@/signature/serveur/ca'
export {
  creerEnveloppe,
  lireEnveloppe,
  lireParJeton,
  marquerOuverte,
  marquerLectureComplete,
  creerCode,
  verifierCode,
  creerSession,
  verifierSession,
  refuser,
  renouvelerJeton,
  annuler,
  expirer,
  enveloppesActives,
  purgerSecretsExpires,
  hacherJeton,
  cleSignataire,
  creerCodePour,
  verifierCodePour,
  nouveauJeton,
  type StatutEnveloppe,
  FichierAbsent,
  STATUTS_ACTIFS,
  NATURES_SIGNABLES,
  SESSION_VALIDITE_MIN,
  type Enveloppe,
  type EntreeEnveloppe,
  type EnveloppeCreee,
  type LectureJeton,
  type ResultatCode,
} from '@/signature/serveur/enveloppes'
export { journaliser, lireJournal, lireJournalComplet, verifierChaine, verifierChaineListe, verifierChaineSignee, teteJournal, supprimerJournal, imposerCleJournal, empreinteEvenement, canonique, EMPREINTE_ORIGINE, type Entree, type ResultatChaineSignee } from '@/signature/serveur/journal'
/* Certificat personnel, dossier de preuve complet, versions, ancrage, intégrité, SMS (prêt, inactif). */
export { delivrerCertificatSignataire, signerAvecSignataire, signerDocumentSignataire, CertificatSignataireInutilisable, MENTION_CERTIFICAT_PERSONNEL, VALIDITE_CERTIFICAT_SIGNATAIRE_MS, type CertificatSignataire } from '@/signature/serveur/certificat-signataire'
export { chargerDonneesDossierComplet, construireDossierPreuveComplet, produireDossierPreuveComplet, EnveloppeIntrouvable, PREUVE_CONSERVATION_ANS, type FichiersDossierComplet, type OptionsDossierComplet } from '@/signature/serveur/dossier-complet'
export { listerVersions, derniereVersion, nouvelleVersion, protegerDocumentSigne, estDocumentSigne, type VersionDocument } from '@/signature/serveur/versions'
export { ancrerJournal, dernierAncrage, recapitulerAncrages, verifierAncrages, empreinteAncrage, texteAncrage, type Ancrage, type ResultatAncrage, type ResultatRecap } from '@/signature/serveur/ancrage'
export { DOSSIER_JOURNAL_PREUVE, rangerDansDocumentation } from '@/branchements/documentation-crm'
export { verifierIntegrite, verifierEnveloppe, autoritesConnues, type ResultatIntegrite, type Ecart } from '@/signature/serveur/integrite'
export { creerJetonDessin, verifierJetonDessin, consommerJetonDessin, deposerDessin, dessinDuJeton, lireImageDessin, genererQr, urlDessin, decoderDessin, messageJetonDessin, SIGNATAIRE_IMPLICITE, idDessin } from '@/signature/serveur/qr'
export { signer, fusionnerChamps, scellerEnveloppe, avecMentionsQualite, type DemandeSignature, type OptionsScellement, type ResultatSignature, type Cosignataire, type DonneesScellement } from '@/signature/serveur/scellement'
/*
 * Plusieurs signataires (./signataires.ts), pour la page client (QR, refus) et la partie cryptographique (journal) :
 *   lireParJetonSignataire(base, jeton)                         → { enveloppe, signataire, signataires, champs (les siens) } ou raison
 *   ouvrirSignataire / lectureCompleteSignataire(base, env, s, ctx)
 *   creerCodeSignataire(base, env, s, ctx) → { code }            (un code par signataire ; clé codes/sessions : cleSignataire)
 *   verifierCodeSignataire(base, env, s, code, ctx) → { ok, sessionJeton }   verifierSessionSignataire(base, envId, sId, jeton)
 *   signerSignataire(base, dossier, { enveloppeId, signataireId, champs, consentement, sessionJeton, contexte }, { espaceUrl })
 *       → { finalise: true, preuve } (tous les obligatoires ont signé) ou { finalise: false, suivants } (partiellement_signee)
 *   refuserSignataire(base, env, s, ctx, { motif, commentaire })   renouvelerJetonSignataire(base, env, s, 'relance')
 *   creerEnveloppeMulti (worker), envoyerLienSignature, lireSignataires, versSignataire, signataireVirtuel (compatibilité signataire unique)
 */
export {
  creerEnveloppeMulti,
  lireSignataires,
  lireParJetonSignataire,
  ouvrirSignataire,
  lectureCompleteSignataire,
  creerCodeSignataire,
  verifierCodeSignataire,
  verifierSessionSignataire,
  renouvelerJetonSignataire,
  envoyerLienSignature,
  fusionnerChampsSignataire,
  signerSignataire,
  refuserSignataire,
  signataireVirtuel,
  estVirtuel,
  versSignataire,
  cosignataire,
  lienSignature,
  type LigneSignataire,
  type EntreeEnveloppeMulti,
  type EnveloppeMultiCreee,
  type SignataireCree,
  type LectureJetonSignataire,
  type DemandeSignatureSignataire,
  type OptionsSignatureSignataire,
  type ResultatSignatureSignataire,
  type FusionSignataire,
} from '@/signature/serveur/signataires'
export { verifierPdf, type ResultatVerification, type OptionsVerification } from '@/signature/serveur/verification'
export { FournisseurInterne, FournisseurPrestataire, PrestataireDesactive, fournisseurSignature } from '@/signature/serveur/fournisseur'
export { construireDossier, ligneAffichage, resumeChamps, nouveauPreuveId } from '@/signature/serveur/preuve'
export { analyserUserAgent, masquerEmail, jourParis, heureParis, dateLisible } from '@/signature/serveur/contexte'
export { lireElement, lireSection, nomContact, reecrireElement, reecrireDansTransaction, mettreEnFileEmail, lireFichier, fichierPresent, stockerFichier, urlFichier, type EmailAuto, type PieceEmail } from '@/branchements/documents-crm'
export { incrusterChamps, fusionner, scellerPades, compterPages, PdfIllisible, RAISON_SCELLEMENT } from '@/signature/serveur/pdf'
export { creerZip } from '@/signature/serveur/zip'
