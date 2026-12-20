# Signature électronique pour CRM sur mesure

Le code source complet d'un module de **signature électronique** à intégrer dans **votre propre CRM**.
Ce n'est ni une application prête à l'emploi, ni une API, ni un service en ligne : c'est le **code brut**, extrait
d'un CRM réel où il fonctionne en production, puis rendu neutre. À vous de le brancher sur vos données, vos e-mails et
vos écrans, à votre façon. Si vous travaillez avec **Claude Code**, lisez d'abord [CLAUDE.md](CLAUDE.md).

> **Valeur juridique : signature électronique SIMPLE** au sens du règlement eIDAS, recevable en justice, avec un dossier
> de preuve complet. Ce n'est **pas** une signature qualifiée. Tout est expliqué, textes officiels à l'appui, dans
> [VALEUR-JURIDIQUE.md](VALEUR-JURIDIQUE.md). Lisez-le avant de vous en servir pour vos clients.

## Ce que fait le module

- **Plusieurs signataires** par document, avec ou sans **ordre** (le suivant reçoit son lien quand le précédent a signé),
  signataires obligatoires ou facultatifs, **refus** motivé possible.
- **Lien personnel** envoyé par e-mail (valable 30 jours par défaut), **rappels**, **expiration**, **annulation**,
  **envoi programmé** à une date et une heure.
- **Lecture complète** du document exigée, puis **code à 6 chiffres** par e-mail (10 minutes, 5 essais), puis
  **consentement explicite**. Code par **SMS** prévu (prêt dans le code, aucun fournisseur branché).
- **Champs placés sur le PDF** : signature, paraphe, date, nom, mention manuscrite, texte, case à cocher, qualité du
  signataire — chacun attribué à un signataire. Signature **dessinée** à la souris, au doigt, ou sur son **téléphone en
  scannant un QR code** (lien à usage unique).
- **Cryptographie** :
  - une **autorité de certification interne** délivre à chaque signataire un **certificat X.509 personnel**, valable
    une heure, avec lequel le PDF est signé ; la clé privée est détruite aussitôt ;
  - le PDF est ensuite **scellé** avec la clé de l'organisation, et un **certificat de signature** lisible est ajouté
    à la fin du PDF.
- **Journal de preuves** :
  - chaque événement est horodaté avec l'adresse IP et le navigateur : envoi, ouverture, lecture, code, consentement,
    signature, refus ;
  - les entrées sont **chaînées** par empreintes SHA-256 et **signées** par une clé distincte ;
  - la base de données **refuse toute modification ou suppression** des entrées (déclencheur PostgreSQL) ;
  - un **ancrage quotidien** de l'état du journal est enregistré.
- **Dossier de preuve complet** : le PDF signé, le certificat de preuve, le journal, les images des signatures et les
  certificats.
- **Vérification d'un PDF signé** (intégrité et signatures), et **contrôle d'intégrité** hebdomadaire de tous les
  documents signés, avec alerte en cas d'écart.
- **Versions** : un document signé n'est jamais écrasé ; toute modification crée une nouvelle version liée.

## Ce que contient le dépôt

| Dossier | Contenu |
| --- | --- |
| `src/signature/serveur/` | Le moteur : enveloppes, signataires, codes, scellement PDF, autorité de certification, clés, journal, ancrage, preuve, vérification, intégrité, QR code, SMS |
| `src/signature/client/` | Les écrans du signataire (React + Tailwind) : parcours complet, lecteur PDF, signature dessinée, QR code, vérification d'un PDF |
| `src/signature/regles/` | Règles pures (signataires, champs, statuts), testées |
| `src/signature/emails/` | Gabarits HTML des e-mails de signature (invitation, code, rappel, document signé, refus…) |
| `src/signature/schema/` + `migrations/` | Les tables PostgreSQL (Drizzle ORM) et leurs migrations SQL |
| `src/branchements/` | 🔌 **Les « tuyaux » à brancher sur votre CRM** : base, données du CRM, e-mails, stockage des fichiers, accès, impression PDF… avec une implémentation de référence qui marche telle quelle |
| `src/marque.ts`, `tailwind.marque.ts`, `public/logo-a-remplacer.*` | ✏️ **Votre identité** : nom (`XXXXSign`), domaine, couleurs, logo |
| `exemples/next/` | Les routes d'API et les pages Next.js (App Router) telles qu'elles étaient branchées dans le CRM d'origine |
| `exemples/worker/` | Les tâches de fond d'origine : création des demandes, rappels, expirations, ancrage, intégrité |
| `scripts/generer-cles.ts` | Création de l'autorité de certification et des clés (une fois, sur votre serveur) |

## Technologies

TypeScript strict, Node.js 20.18 ou plus, PostgreSQL et Drizzle ORM. Pour les PDF : pdf-lib, @signpdf et node-forge ; pour
l'impression des certificats, Chromium piloté par Playwright. Les écrans sont en React 19 avec Tailwind CSS, les
exemples en Next.js 15. Le module peut se brancher sur un autre framework : seuls `src/branchements/http.ts` et les
exemples dépendent de Next.js.

## Démarrer

```bash
npm install
npm run verifier            # compilation TypeScript (doit être vide)
npm test                    # tests purs ; les tests d'intégration sont sautés sans base
TEST_DATABASE_URL=postgres://moi:motdepasse@127.0.0.1:5432/signature_test npm test   # tous les tests (base créée et migrée seule)
```

Ensuite, dans l'ordre :

1. [A-REMPLACER.md](A-REMPLACER.md) : mettre votre nom, votre domaine, vos couleurs et votre logo.
2. [BRANCHEMENTS.md](BRANCHEMENTS.md) : brancher chaque tuyau sur votre CRM. La notice dit, pour chacun, ce qui casse
   s'il manque.
3. [SECURITE.md](SECURITE.md) : les clés, les secrets et la mise en production.
4. [VALEUR-JURIDIQUE.md](VALEUR-JURIDIQUE.md) : ce que vaut la signature, et quand passer par un prestataire qualifié.

## Licence

[MIT](LICENSE) : vous en faites ce que vous voulez, y compris dans un logiciel commercial. Le code est **fourni tel
quel, sans garantie** : vous êtes responsable de son intégration, de sa sécurité et de son usage juridique.
