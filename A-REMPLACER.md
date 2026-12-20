# Ce qu'il faut remplacer (identité de VOTRE outil)

Le code est neutre : tout ce qui portait le nom, le logo ou les coordonnées de l'entreprise d'origine a été remplacé
par des valeurs `XXXX` et marqué ✏️ dans le code. Pour tout lister : `grep -rn "✏️" src exemples tailwind.marque.ts`.

Exemple suivi ci-dessous : une entreprise **Hermes**, site **hermes.example** → outil **HermesSign**. C'est un nom
d'exemple, sans lien avec une marque existante ; `.example` est un domaine réservé aux exemples.

## 1. Les textes : un seul fichier, `src/marque.ts`

| Valeur | Remplacer par (exemple) | Où ça apparaît |
| --- | --- | --- |
| `nom: 'XXXX'` | `'Hermes'` | En-têtes des pages et des e-mails, repli quand les réglages « entreprise » sont vides |
| `nomSign: 'XXXXSign'` | `'HermesSign'` | Nom de l'outil partout : pages du signataire, e-mails, certificats imprimés, nom de l'autorité de certification, PDF signés, journal |
| `domaine: 'XXXX.fr'` | `'hermes.example'` | Identifiant du logo dans les e-mails (`cid:logo@hermes.example`) |

Tous les endroits qui utilisent ces valeurs sont marqués ✏️ (une soixantaine, dans près de 30 fichiers). Vous n'avez
rien à changer chez eux : ils lisent `src/marque.ts`.

> **Avant la première signature réelle.** Le nom de l'outil est inscrit dans le certificat de l'autorité de
> certification au moment de sa création (`npm run cles`). Remplacez donc `nomSign` **avant** de créer les clés.
> Sinon, les certificats garderont « XXXXSign ».

## 2. Le logo

| Fichier | Usage | Remplacer par |
| --- | --- | --- |
| `public/logo-a-remplacer.png` | En-tête et pied des pages de signature (`src/signature/client/MarqueSign.tsx`) | Votre logo carré, 320 × 320 px, PNG. Gardez le nom ou changez le chemin dans `MarqueSign.tsx` |
| `public/logo-a-remplacer.svg` | Même logo en vectoriel (facultatif) | Votre logo SVG |
| Logo des e-mails | Joint par **votre** service d'envoi, en pièce *inline* avec le Content-ID `CID_LOGO` (voir BRANCHEMENTS.md, section 3) | Votre logo PNG, 96 × 96 px conseillé |

## 3. Les couleurs

**Pages React** : classes Tailwind `marque-*`. Changez les valeurs dans `tailwind.marque.ts`, c'est tout.

**Couleurs en dur** dans les styles en ligne des e-mails, des certificats imprimés, des pages et de quelques
composants. Ces supports n'ont pas de feuille de style externe. La palette par défaut est neutre (ardoise + indigo) :
faites un rechercher-remplacer de ces valeurs, en hexadécimal **et** en `rgba(…)`, par les vôtres.

| Couleur par défaut | `rgba` équivalent | Rôle |
| --- | --- | --- |
| `#1F2937` | `rgba(31,41,55,…)` | Sombre principal (textes, bandeaux) |
| `#4F46E5` | `rgba(79,70,229,…)` | Accent (filets, « Sign », icônes, boutons secondaires) |
| `#3730A3` | `rgba(55,48,163,…)` | Accent secondaire |
| `#DC2626` | `rgba(220,38,38,…)` | Bouton principal / alerte |
| `#6B7280` | — | Gris des textes secondaires |
| `#F3F4F6` | `rgba(243,244,246,…)` | Fond très clair |

Fichiers concernés : `src/signature/client/*`, `src/signature/emails/gabarits-signature.ts`,
`src/signature/serveur/certificat.ts`, `serveur/pdf.ts`, `serveur/qr.ts`, `src/signature/regles/signataires.ts`
(palette qui distingue les signataires sur le PDF ; son test `regles/signataires.test.ts` doit suivre) et
`exemples/next/app/*`.

## 4. Les polices

Inter, avec repli sur les polices du système : à charger par votre site, citée dans `tailwind.marque.ts` et dans les
styles en ligne des e-mails et des certificats. Remplacez-la si votre charte en utilise une autre.

## 5. Les adresses et la configuration

Rien n'est écrit en dur : tout passe par l'environnement (`.env.exemple`).
- `ESPACE_URL` : adresse publique des pages de signature, par exemple `https://signature.hermes.example`.
- `CRM_URL` : votre back-office.
- `SIGN_DIR` et `SIGN_P12_PASSWORD` : les clés (voir SECURITE.md).

## 6. Les textes juridiques

Le niveau affiché (« Signature électronique simple · XXXXSign ») et la mention légale sont dans
`src/signature/contrat-complet.ts` (`NIVEAU`, `MENTION_LEGALE`). Ne les changez que si vous changez vraiment le niveau
de signature : voir VALEUR-JURIDIQUE.md.
