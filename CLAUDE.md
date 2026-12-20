# Guide pour Claude Code — intégrer ce module de signature dans un CRM

Tu aides un développeur à intégrer ce module de signature électronique dans **son** CRM. Le code est du TypeScript
strict (alias `@/` = `src/`), testé et en état de marche. Avant de modifier quoi que ce soit, lis dans l'ordre :
README.md, BRANCHEMENTS.md, A-REMPLACER.md, SECURITE.md, VALEUR-JURIDIQUE.md.

## Comment le code est rangé
- **`src/signature/`** : le module. `serveur/` (moteur), `client/` (écrans React), `regles/` (règles pures),
  `emails/` (gabarits), `schema/` (tables), `contrat.ts` et `contrat-complet.ts` (types partagés : enveloppe,
  signataire, champ, dossier de preuve).
  - **Touche-le le moins possible** : c'est la partie testée et éprouvée.
  - Point d'entrée serveur : `src/signature/serveur/index.ts`, qui liste et décrit toutes les fonctions.
- **`src/branchements/`** : les tuyaux marqués 🔌. C'est **ici** que l'intégration se fait.
  - Chaque fichier explique en tête ce qu'il fait et ce qu'il faut remplacer.
  - L'implémentation de référence fonctionne : remplace-la seulement par l'équivalent dans le CRM de l'utilisateur.
- **`src/marque.ts`**, **`tailwind.marque.ts`**, **`public/logo-a-remplacer.*`** : l'identité, marquée ✏️.
  - Valeurs `XXXX` à remplacer, par exemple Exemple → `ExempleSign`.
  - `grep -rn "✏️" .` liste tout ce qu'il faut faire.
- **`exemples/`** : routes Next.js, pages et tâches de fond telles qu'elles tournaient dans le CRM d'origine.
  - À recopier et adapter dans l'application de l'utilisateur.
  - Elles sont compilées et une partie est testée.

## Méthode d'intégration conseillée
1. **Demande à l'utilisateur** :
   - son framework (Next.js ou autre) ;
   - sa base de données et son ORM ;
   - comment il envoie ses e-mails ;
   - où sont stockés ses fichiers ;
   - comment ses documents et ses clients sont modélisés ;
   - comment se fait la connexion à son back-office.
2. **Fais un plan** : un tuyau à la fois (BRANCHEMENTS.md, sections 1 à 10). Pour chacun, dis ce que tu remplaces et
   par quoi.
3. **Commence par les données** (section 2 : documents, clients, réglages) et les **e-mails** (section 3). Ce sont les
   deux points propres à chaque CRM.
4. **Garde les signatures des fonctions** des tuyaux (noms, paramètres, retours). Le module les appelle telles quelles.
5. **Après chaque étape** : `npm run verifier` (doit être vide) et les tests. Les tests d'intégration ont besoin
   d'une base `…_test` : `TEST_DATABASE_URL=… npm test`.
6. **Remplacements ✏️** : en dernier (A-REMPLACER.md).

## Règles à ne jamais enfreindre
- **Ne jamais écrire que la signature est « qualifiée »**, ni « avancée », sans que les conditions de
  VALEUR-JURIDIQUE.md (section 4) soient réellement remplies. Le niveau par défaut est **simple**.
- **Ne jamais affaiblir la preuve** :
  - ne retire pas la migration `0001` (journal en ajout seul) ;
  - n'écris jamais dans `evenements_preuve`, `ancrages_journal` ni `versions_documents` en dehors des fonctions du
    module ;
  - ne supprime jamais un fichier marqué immuable.
- **Ne jamais renvoyer « signé » sans scellement réel** : les routes d'exemple répondent 503 quand les clés ou
  l'impression manquent. Garde ce comportement.
- **Jamais de secret dans Git** : `SIGN_P12_PASSWORD`, dossier `SIGN_DIR` (fichiers `.p12`), `.env`.
- **Le jeton d'un lien de signature et le code à 6 chiffres** :
  - ils ne se journalisent jamais ;
  - dans les tables du module, seule leur empreinte est stockée ;
  - ils figurent en clair dans l'e-mail en file jusqu'à son envoi, puis le service d'envoi doit les masquer
    (`masquerApresEnvoi`, dans le texte ET dans `mail.gabarit`) : vérifie que l'intégration le fait.
- **Ne change pas le format canonique du journal** (`src/signature/serveur/journal.ts`, `canonique`), ni celui des
  empreintes : les preuves déjà produites ne se vérifieraient plus.
- **Garde toute entrée validée par Zod** et les limites anti-abus : code (5 essais, 10 min), envois de code (5 par
  heure), requêtes par adresse IP.

## Commandes
```bash
npm install
npm run verifier        # tsc --noEmit
npm test                # vitest (tests d'intégration sautés sans TEST_DATABASE_URL)
npm run migrations      # nouvelle migration après une modification de src/schema.ts
npm run cles            # crée l'autorité et les clés (une fois, sur le serveur ; voir SECURITE.md)
```
