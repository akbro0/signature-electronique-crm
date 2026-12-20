# Brancher le module sur votre CRM

Le module ne vit pas seul : il lit le document à signer dans votre CRM, met des e-mails en file, stocke des fichiers,
répond à des routes HTTP et tourne en tâche de fond. Chaque point de contact est un **tuyau** marqué 🔌 dans le code
(`src/branchements/`). Tous ont une **implémentation de référence qui fonctionne telle quelle** : les tests passent
avec elle. Vous pouvez la garder ou la remplacer par l'accès à vos propres données.

Ordre conseillé : **1 → 10**. Le tableau final dit ce qui casse si un tuyau manque.

---

## Le parcours, de bout en bout

```
CRM : le document (PDF) est prêt, l'utilisateur place les champs et choisit les signataires
  → le document porte  status = 'envoyé'  et  sig = { sentAt, signataires, fields, message… }
Tâche de fond « signature » (exemples/worker/signature.ts)
  → crée l'enveloppe, un jeton par signataire, met en file l'e-mail « Document à signer »
  → réécrit le document : sig.enveloppeId, sig.lien, sig.expireLe, sig.signataires (statuts)
Signataire : ouvre ESPACE_URL/signer/<jeton>          (pages : exemples/next/app/signer)
  → lit tout le document → reçoit un code par e-mail → saisit le code → remplit ses champs → consent → signe
Serveur (routes : exemples/next/app/api/signature)
  → certificat personnel du signataire, signature du PDF, journal de preuve signé
  → dernier signataire obligatoire : scellement final, certificat de signature ajouté au PDF, dossier de preuve
  → réécrit le document : status = 'signé', urlSigne, proof ; e-mail « Votre document signé » à chacun
Tâches de fond : rappels, expirations, ancrage quotidien du journal, contrôle d'intégrité hebdomadaire
```

---

## 1. La base de données — `src/branchements/base.ts`

- Créez les tables : les fichiers SQL de `migrations/` dans l'ordre (ou `drizzle-kit migrate`).
  - `0000` : tables du module et tables « CRM » de référence ;
  - `0001` : **déclencheurs qui interdisent de modifier ou supprimer les preuves**. Ne le sautez pas.
- `db()` ouvre un pool PostgreSQL sur `DATABASE_URL`. Si votre CRM a déjà un client Drizzle, faites pointer `db()`
  dessus, en ajoutant les tables de `@/schema`.
- **S'il manque** : rien ne fonctionne.

## 2. Les données de votre CRM — `src/branchements/documents-crm.ts` et `moteur-crm.ts`

C'est **le tuyau principal**. L'implémentation de référence range tout dans une table générique `elements`
(collection, id, données JSON). Dans votre CRM, remplacez ces fonctions par l'accès à vos propres tables :

| Fonction | Rôle |
| --- | --- |
| `lireElement(ex, collection, id)` | Lire un document, un contact ou des réglages |
| `lireSection(ex, 'entreprise' \| 'crm')` | Lire les réglages |
| `reecrireDansTransaction(tx, 'docs', id, champs)` / `reecrireElement` | Mettre à jour le document (statut, signature) |
| `mettreEnFileEmail(tx, email)` | Mettre un e-mail en file (voir 3) |
| `stockerFichier`, `lireFichier`, `fichierPresent`, `urlFichier` | Fichiers (voir 4) |
| `prendreVerrouSync(tx)`, `appliquerDansTransaction(tx, …)` | Verrou des écritures et écriture générique (activités) |

### Le document à signer (collection `docs`)

**Lu par le module :**

| Champ | Exigence |
| --- | --- |
| `id` | Identifiant du document |
| `kind` | L'un de `devis`, `rapport`, `maintenance`, `document`, `annexe` (liste `NATURES_SIGNABLES` dans `src/signature/serveur/enveloppes.ts`, à adapter) |
| `status` | Doit valoir `'envoyé'` pour que la demande parte |
| `url` | Adresse du PDF à signer, `/api/files/<sha256>` (voir `shaDepuisUrl` dans `src/branchements/divers.ts`). Le PDF doit être dans le stockage (4) |
| `title`, `ref` | Titre et numéro affichés (voir `numeroDe` dans `divers.ts`) |
| `cid` | Identifiant du client (collection `contacts`) |
| `sig.sentAt` | Date de la demande (sa présence déclenche l'envoi) |
| `sig.signataires[]` | Signataires (type `SignataireSaisi`, `src/signature/regles/signataires.ts`). S'il est absent, le client `cid` signe seul |
| `sig.fields[]` | Champs à remplir (type `ChampSignature`, `src/signature/contrat-complet.ts`) : `id`, `type`, `page` (à partir de 1), `x`, `y`, `w`, `h` **en % de la page**, `signataireId`, `obligatoire` |
| `sig.message` | Message personnel de l'expéditeur (facultatif) |
| `sig.programmeLe` | Date ISO d'envoi programmé (facultatif) |
| `sig.relance` | Horodatage d'un rappel demandé. Le module le compare à `sig.relanceTraitee` |

**Écrit par le module :**
- pendant la demande : `sig.enveloppeId`, `sig.lien` (page sans le jeton), `sig.expireLe`, `sig.email`, `sig.signataires` (avec leurs statuts), `sig.viewedAt`, `sig.relanceTraitee`, `sig.expire` ;
- à la fin : `status: 'signé'`, `signedVia`, `signedAt`, `urlSigne` (PDF signé), `proof` (dossier de preuve, type `DossierPreuve`, `src/signature/contrat.ts`) ;
- en cas de refus : `status: 'refusé'` et `sig.refus`.

**Pour annuler une demande**, retirez `sig` du document : la tâche de fond annule l'enveloppe.

> Le module ne fournit **pas** l'écran où l'utilisateur place les champs sur le PDF et choisit les signataires :
> c'est votre CRM qui remplit `sig.fields` et `sig.signataires`. Le composant `src/signature/client/LecteurPdf.tsx`
> (rendu du PDF par pdf.js) peut vous servir de base.

### Le client (collection `contacts`)
`prenom`, `nom`, `entreprise`, `fonction`, `email`, `tel`. Il sert de signataire par défaut.

### Les réglages (collection `settings`)
- **`entreprise`** : `nom`, `raison`, `adresse`, `tel`, `email`, `site`, `siret`. Ils apparaissent dans les e-mails et
  les certificats. `email` est l'expéditeur des e-mails.
- **`crm`** : `sms.fournisseur`, facultatif (voir 9).

### Les activités (collection `activities`)
E-mails en file, voir 3, et trace d'un refus.

### La Documentation (collections `library.folders` / `library.files`)
`src/branchements/documentation-crm.ts` y range les fichiers d'ancrage du journal. C'est facultatif : remplacez-le
par votre propre gestion de documents, ou par un simple dossier.

## 3. Les e-mails — `mettreEnFileEmail` dans `documents-crm.ts`

Le module **n'envoie aucun e-mail lui-même**. Il les **met en file** (activité `mailauto`, `mail.envoi = 'a_envoyer'`)
**dans la même transaction** que l'action qui les déclenche. Votre service d'envoi doit, pour chaque e-mail en file :

1. **Composer le message** :
   - si `mail.gabarit` existe : `rendreGabaritSignature(mail.gabarit, reglagesEntreprise, avecLogo)`
     (`src/signature/emails/gabarits-signature.ts`), qui renvoie `{ html, texte }` ;
   - sinon : `mail.body` en texte simple.
2. **Joindre** :
   - les `mail.fichiers` (`{ nom, url, taille }`, contenu lu dans le stockage par l'empreinte de `url`) ;
   - si `avecLogo`, votre logo PNG en pièce *inline* avec le Content-ID `CID_LOGO` (`src/signature/emails/outils.ts`).
3. **Envoyer** à `mail.to`, avec `mail.subject`.
4. **Après l'envoi** :
   - remplacer chaque valeur de `mail.masquerApresEnvoi` (jeton du lien, code à 6 chiffres) par « … » partout où
     l'e-mail est enregistré : le texte (`mail.body`) **et** les données du gabarit (`mail.gabarit`). Ni le lien ni le
     code ne doivent rester lisibles dans le CRM ;
   - marquer l'e-mail comme envoyé.

Le modèle `code` contient le **code à 6 chiffres en clair** : ne journalisez jamais le corps des e-mails.

Variante plus simple : réécrivez `mettreEnFileEmail` pour qu'elle enregistre l'e-mail dans **votre** file d'envoi.
N'envoyez jamais directement depuis la transaction : un e-mail ne doit partir qu'une fois la transaction validée.

**S'il manque** : les signataires ne reçoivent ni lien ni code, donc personne ne peut signer.

## 4. Le stockage des fichiers — `src/branchements/stockage.ts`

- Fichiers rangés par empreinte : `STORAGE_DIR/aa/bb/<sha256>`, et registrés dans la table `fichiers`.
- Les preuves sont marquées **immuables** : ne les effacez jamais.
- Le PDF à signer doit y être **avant** l'envoi. La tâche de fond attend qu'il soit présent.
- Votre CRM doit servir `/api/files/<sha256>` (PDF signé `urlSigne`, pièces des e-mails), ou alors adaptez
  `urlFichier` et `shaDepuisUrl`.
- **S'il manque** : « fichier absent », la demande reste en attente.

## 5. Les clés — `scripts/generer-cles.ts` (voir SECURITE.md)

- `npm run cles`, une fois sur le serveur, crée trois éléments dans `SIGN_DIR`, protégés par `SIGN_P12_PASSWORD` :
  - l'autorité de certification ;
  - la clé de **scellement** ;
  - la clé du **journal**.
- **Sauvegardez ce dossier** : sans lui, plus aucune signature, et plus aucune vérification des anciennes.
- **S'il manque** : la signature répond 503, « clés absentes ». Le module ne prétend jamais avoir signé sans avoir
  réellement scellé.

## 6. L'impression des certificats — `src/branchements/impression.ts`

- Chromium sans interface, via Playwright : `npx playwright install --only-shell chromium`.
- Il imprime le « Certificat de signature » ajouté au PDF et le « Certificat de preuve ».
- Vous pouvez le remplacer par votre propre moteur HTML → PDF, en gardant le type `Imprimeur`.
- **S'il manque** : la finalisation échoue (503) et le signataire peut réessayer.

## 7. Les routes HTTP et les pages — `exemples/next/` et `src/branchements/http.ts`

Ce sont les routes d'origine, telles qu'elles tournaient. Pour les utiliser dans votre application Next.js (App Router) :
1. copiez dans le `src/` de votre application : `src/signature/`, `src/branchements/`, `src/schema.ts` et
   `src/marque.ts`, avec l'alias `@/` qui pointe vers ce `src/` (`tsconfig.json` : `"paths": { "@/*": ["./src/*"] }`) ;
2. copiez `public/logo-a-remplacer.*` dans votre dossier `public/` ;
3. copiez `exemples/next/app/*` dans votre dossier `app/`.

| Route (`/api/signature/<jeton>/…`) | Rôle |
| --- | --- |
| `ouvrir` | Ouvre l'enveloppe et renvoie le document, sans e-mail complet |
| `document` | Le PDF à lire |
| `lecture` | Lecture complète terminée |
| `code` | Envoie le code (5 envois par heure au plus) |
| `verifier` | Vérifie le code, puis pose un cookie de session de signature |
| `signer` | Signe : champs et consentement |
| `refuser` | Refus motivé |
| `signe` | Télécharge le PDF signé |
| `qr`, `dessin`, `dessin/[code]` | Signature sur téléphone par QR code |
| `/api/signature/verifier-pdf` | Vérifie un PDF signé : public, limité par adresse IP ; depuis le CRM, une session est demandée |

Pages : `exemples/next/app/signer/[jeton]` (parcours du signataire), `…/dessin/[code]` (page du téléphone) et
`exemples/next/app/verifier` (vérification publique d'un PDF signé, citée dans le certificat imprimé).

À régler :
- **`ESPACE_URL`** : adresse publique des pages de signature. **`CRM_URL`** : votre back-office. Les routes de
  signature ne répondent que sur l'hôte de `ESPACE_URL` (`gardeEspace`).
- **`X-Real-IP`** : votre mandataire inverse doit poser l'IP réelle (nginx : `proxy_set_header X-Real-IP $remote_addr;`).
  Elle sert au journal de preuve et aux limites anti-abus.
- **Autre framework** : réécrivez `src/branchements/http.ts` et les routes. Elles sont courtes, toute la logique est
  dans `src/signature/serveur/`.

## 8. Les tâches de fond — `exemples/worker/`

| Tâche | Quand | Rôle |
| --- | --- | --- |
| `executerTacheSignature` (`signature.ts`) | Toutes les 10 min, et juste après chaque modification d'un document | Crée les demandes, rappels, annulations, expirations, envois programmés |
| `executerAncrage` (`ancrage.ts`) | Chaque jour à 23 h 30 | Ancre l'état du journal de preuve |
| `executerRecapAncrages` (`ancrage.ts`) | Le 1er et le 15 à 7 h | Récapitulatif des ancrages par e-mail à l'organisation |
| `executerIntegrite` (`integrite.ts`) | Chaque dimanche à 4 h | Vérifie tous les documents signés ; e-mail d'alerte en cas d'écart |

Planifiez-les avec votre outil : cron, pg-boss, BullMQ… Heures exprimées à Paris.

**Si elles manquent** : aucune demande ne part, et ni rappel, ni expiration, ni ancrage n'a lieu.

## 9. Le SMS (facultatif) — `src/signature/serveur/sms.ts`

Prêt mais **inactif** : aucun fournisseur n'est branché. Choix du fournisseur par `settings.crm.sms.fournisseur` ou
`SMS_FOURNISSEUR`, clé par `SMS_CLE`. Ajoutez votre fournisseur dans `sms.ts`. Un SMS en second facteur renforce
l'identification (voir VALEUR-JURIDIQUE.md).

## 10. L'accès au back-office, les limites et l'interface

- **`src/branchements/acces.ts`** : vérifie que l'utilisateur est connecté à votre CRM. Il **refuse tout** par défaut.
- **`src/branchements/limite-debit.ts`** : limites anti-abus (codes faux, envois de code, requêtes par IP). Il
  fonctionne tel quel avec la table `limites_debit`.
- **Interface** : React avec Tailwind CSS 3.
  - Fusionnez `tailwind.marque.ts` dans votre configuration, et ajoutez `src/signature/**` à son `content`.
  - Police : Inter, à charger vous-même ou à remplacer.
  - Le petit kit `src/branchements/ui/` (Modal, Spinner, boutons) peut être remplacé par le vôtre.
  - La classe `marque-tw` entoure les fenêtres du kit. Dans le CRM d'origine, elle limitait la remise à zéro des styles
    de Tailwind (*preflight*) à ces blocs. Si votre site utilise déjà Tailwind partout, laissez-la vide.

---

## Ce qui casse si un tuyau manque

| Tuyau | Symptôme |
| --- | --- |
| Base (1) | Rien ne démarre |
| Données du CRM (2) | Aucune demande créée, ou document jamais marqué « signé » dans le CRM |
| E-mails (3) | Personne ne reçoit le lien ni le code, donc personne ne peut signer |
| Stockage (4) | La demande reste « en attente du PDF », et le PDF signé est introuvable |
| Clés (5) | La signature est refusée (503) |
| Impression (6) | La finalisation est refusée (503) |
| Routes et pages (7) | Le lien envoyé mène à une page introuvable |
| `X-Real-IP` (7) | Journal de preuve sans IP réelle, et limites anti-abus faussées |
| Tâches de fond (8) | Aucune demande ne part ; ni rappel, ni expiration, ni ancrage |
| Accès (10) | La vérification de PDF depuis le CRM est refusée (401) |

Après chaque branchement, relancez `npm run verifier` et `npm test` (avec `TEST_DATABASE_URL`) : les tests couvrent
le parcours complet.
