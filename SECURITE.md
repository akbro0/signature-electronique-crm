# Sécurité et mise en production

## Les clés

`npm run cles` (script `scripts/generer-cles.ts`) crée dans `SIGN_DIR` :

| Élément | Usage |
| --- | --- |
| **Autorité de certification** interne | Délivre le certificat personnel de chaque signataire (une heure, à usage unique) |
| **Clé de scellement** | Scelle le PDF final |
| **Clé du journal** | Signe chaque entrée du journal de preuve et chaque ancrage |

- Une clé par usage : une clé de journal compromise ne permet pas de sceller des PDF, et inversement.
- Fichiers : la clé de scellement et la clé du journal sont des PKCS#12 (`.p12`) ; l'autorité est un certificat
  `ca.crt.pem` et une clé `ca.key.pem` chiffrée (AES-256). Tous sont protégés par `SIGN_P12_PASSWORD`, en droits 600
  dans un dossier en droits 700, et ne sont **jamais écrasés**.
- Relancer le script ne crée que ce qui manque.
- Options :
  - `--nouvelle` : renouvelle les clés. Les anciennes restent utilisables pour **vérifier** ;
  - `--revoquer <id>` : révoque une clé ;
  - `--usage scellement|journal` : limite l'action à une seule clé ;
  - `--annee AAAA` : année inscrite dans l'identifiant des nouvelles clés (par défaut, l'année en cours).

**À faire absolument :**
- `SIGN_P12_PASSWORD` long et aléatoire (12 caractères minimum, 32 conseillés : `openssl rand -base64 32`), gardé hors
  de Git.
- `SIGN_DIR` **hors** du dossier de l'application et hors du dossier servi par le web.
- **Sauvegardez `SIGN_DIR` et le mot de passe**, séparément, en lieu sûr. Sans eux, impossible de vérifier vos
  anciennes signatures.
- Gardez à part le certificat de l'autorité (fichier `.pem` public) : il sert à vérifier les PDF signés.

## La base de données

- La migration `0001` rend `evenements_preuve`, `ancrages_journal` et `versions_documents` **en ajout seul** :
  - un déclencheur refuse UPDATE, DELETE et TRUNCATE ;
  - elle retire aussi ces droits au rôle applicatif quand il n'est pas propriétaire des tables.
- **Recommandé** : un rôle propriétaire pour les migrations, et un autre rôle, non propriétaire, pour l'application.
- Seule exception : la fin de la durée de conservation. La suppression n'est alors possible que dans une transaction
  qui pose `signature.purge_preuve = 'conservation_echue'` (fonction prévue dans `journal.ts`).
- **Sauvegardez la base régulièrement.** Le dossier de preuve d'un document signé n'existe que là et dans le stockage.

## Le stockage

`STORAGE_DIR` contient les PDF à signer, les PDF signés et les preuves, rangés par empreinte SHA-256.
- Ne le servez jamais directement par le web : passez par une route qui vérifie les droits.
- Sauvegardez-le avec la base.
- Les fichiers marqués **immuables** ne doivent jamais être supprimés ni modifiés.

## Les pages et routes publiques

- **Liens de signature** :
  - jeton aléatoire, stocké **haché** en base ;
  - valable 30 jours par défaut ;
  - rendu invalide par un rappel, qui crée un nouveau jeton.
- **Code par e-mail** :
  - 6 chiffres, 10 minutes, 5 essais, haché en base ;
  - 5 envois par heure au plus ;
  - blocage temporaire après trop d'échecs ;
  - une fois le code validé, la session de signature (15 minutes) passe par un cookie HttpOnly limité au lien du
    signataire (`Path=/api/signature/<jeton>/`).
- **Limites par adresse IP** sur les routes publiques, sauf le suivi du QR code (GET `…/dessin`, appelé en boucle
  pendant que le téléphone dessine). Configurez `X-Real-IP` dans votre mandataire inverse
  (voir BRANCHEMENTS.md, section 7).
- **Origin vérifié** pour toute écriture, et toute entrée validée par Zod.
- **HTTPS obligatoire** : le cookie est `Secure` dès que `ESPACE_URL` est en https.

## Les journaux

Ne journalisez jamais :
- le jeton d'un lien de signature ;
- un code à 6 chiffres ;
- le corps des e-mails de code (le code y est en clair jusqu'à l'envoi : votre service d'envoi doit le masquer
  ensuite, voir BRANCHEMENTS.md, section 3) ;
- `SIGN_P12_PASSWORD`.

Le module ne le fait pas. Vérifiez que votre service d'e-mail ne le fait pas non plus.

## Signaler une faille

Ce code est partagé tel quel, sans support. Si vous trouvez une faille, corrigez-la dans votre copie et, si vous le
pouvez, ouvrez une demande de modification sur le dépôt en décrivant le problème **sans** donner de moyen
d'exploitation prêt à l'emploi.
