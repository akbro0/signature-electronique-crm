# Valeur juridique d'une signature produite par ce module

Ce document explique, sans exagération, ce que vaut en droit une signature produite par ce module de signature électronique, en droit de l'Union européenne et en droit français.

> **En une phrase :** ce module produit une **signature électronique simple**, accompagnée d'un dossier de preuve solide. Elle est recevable en justice et a un effet juridique, mais elle ne bénéficie d'**aucune présomption de fiabilité** : en cas de contestation, c'est à l'organisation qui l'utilise de prouver que le procédé est fiable. Plusieurs exigences de la signature avancée sont remplies, d'autres ne le sont pas (voir la partie 4). Ce module ne produit **jamais** une signature qualifiée.

Textes vérifiés le 20 décembre 2026 sur Légifrance et EUR-Lex (versions en vigueur à cette date).

---

## 1. Le cadre européen : le règlement « eIDAS »

Le texte de référence est le **règlement (UE) n° 910/2014** du 23 juillet 2014 sur l'identification électronique et les services de confiance (dit « eIDAS »), **tel que modifié par le règlement (UE) 2024/1183** du 11 avril 2024. Version consolidée consultée : CELEX 02014R0910-20241018, en vigueur. Ce règlement est directement applicable en France.

### 1.1 Les trois niveaux de signature électronique

**Signature électronique « simple »** (article 3, point 10) : « des données sous forme électronique, qui sont jointes ou associées logiquement à d'autres données sous forme électronique et que le signataire utilise pour signer ». C'est le niveau de base : aucune exigence technique particulière.

**Signature électronique avancée** (article 3, point 11, et article 26, paragraphe 1) : une signature électronique qui satisfait aux **quatre exigences** suivantes :

- a) être liée au signataire de manière univoque ;
- b) permettre d'identifier le signataire ;
- c) avoir été créée à l'aide de données de création de signature électronique que le signataire peut, **avec un niveau de confiance élevé**, utiliser **sous son contrôle exclusif** ;
- d) être liée aux données associées à cette signature de telle sorte que **toute modification ultérieure des données soit détectable**.

L'article 26, paragraphe 2 (ajouté en 2024), prévoit que la Commission peut fixer des normes de référence ; une signature conforme à ces normes sera alors présumée avancée.

**Signature électronique qualifiée** (article 3, point 12) : « une signature électronique avancée qui est créée à l'aide d'un dispositif de création de signature électronique qualifié, et qui repose sur un certificat qualifié de signature électronique ». Le certificat qualifié est délivré par un **prestataire de services de confiance qualifié** (article 3, point 20) ; chaque État membre publie une **liste de confiance** de ces prestataires (article 22). Le dispositif qualifié doit répondre aux exigences de l'article 29 et le certificat à celles de l'article 28.

### 1.2 L'effet juridique (article 25)

- **Article 25, paragraphe 1** : « L'effet juridique et la recevabilité d'une signature électronique comme preuve en justice ne peuvent être refusés au seul motif que cette signature se présente sous une forme électronique ou qu'elle ne satisfait pas aux exigences de la signature électronique qualifiée. »
- **Article 25, paragraphe 2** : « L'effet juridique d'une signature électronique qualifiée est équivalent à celui d'une signature manuscrite. »

Autrement dit : une signature simple ou avancée **n'est pas sans valeur**. Un juge ne peut pas l'écarter pour la seule raison qu'elle n'est pas qualifiée. Mais seule la signature qualifiée est mise par le règlement sur le même plan que la signature manuscrite.

### 1.3 Le cachet électronique (articles 35 à 40)

Ce module ne fait pas que signer pour le compte des signataires : il **scelle** aussi le PDF final avec une clé appartenant à l'organisation. Juridiquement, ce scellement relève plutôt du **cachet électronique**, qui est la « signature » d'une personne morale.

- **Cachet électronique** (article 3, point 25) : « des données sous forme électronique, qui sont jointes ou associées logiquement à d'autres données sous forme électronique pour garantir l'origine et l'intégrité de ces dernières ». Le créateur d'un cachet est une personne morale (article 3, point 24).
- **Cachet électronique avancé** (article 36) : lié au créateur de manière univoque, permettant de l'identifier, créé avec des données que le créateur peut, avec un niveau de confiance élevé, utiliser **sous son contrôle**, et lié aux données de telle sorte que toute modification ultérieure soit détectable.
- **Effet juridique** (article 35) : un cachet non qualifié reste recevable en justice (paragraphe 1) ; seul le **cachet qualifié** bénéficie d'une **présomption d'intégrité** des données et d'**exactitude de leur origine** (paragraphe 2).
- Les articles 37 à 40 traitent des cachets dans les services publics, des certificats qualifiés de cachet, des dispositifs qualifiés de création de cachet et de la validation et de la conservation des cachets qualifiés.

Un cachet atteste que **l'organisation** a émis ou scellé le document ; il ne prouve pas, à lui seul, le consentement d'un signataire.

### 1.4 L'horodatage (articles 41 et 42)

L'**horodatage électronique** (article 3, point 33) associe des données à un instant et prouve qu'elles existaient à cet instant. Un horodatage non qualifié reste recevable (article 41, paragraphe 1) ; seul l'**horodatage qualifié** bénéficie d'une **présomption d'exactitude de la date et de l'heure** (article 41, paragraphe 2). Il doit notamment reposer sur une horloge exacte liée au temps universel coordonné et être signé par un prestataire qualifié (article 42).

---

## 2. Le droit français

### 2.1 L'écrit électronique : article 1366 du Code civil

> « L'écrit électronique a la même force probante que l'écrit sur support papier, sous réserve que puisse être dûment identifiée la personne dont il émane et qu'il soit établi et conservé dans des conditions de nature à en garantir l'intégrité. »

Article 1366 du Code civil, en vigueur depuis le 1er octobre 2016 (LEGIARTI000032042461). Deux conditions donc : **identification** de l'auteur et **intégrité** pendant toute la conservation.

### 2.2 La signature électronique : article 1367 du Code civil

> « La signature nécessaire à la perfection d'un acte juridique identifie son auteur. Elle manifeste son consentement aux obligations qui découlent de cet acte. [...] Lorsqu'elle est électronique, elle consiste en l'usage d'un procédé fiable d'identification garantissant son lien avec l'acte auquel elle s'attache. La fiabilité de ce procédé est présumée, jusqu'à preuve contraire, lorsque la signature électronique est créée, l'identité du signataire assurée et l'intégrité de l'acte garantie, dans des conditions fixées par décret en Conseil d'État. »

Article 1367 du Code civil, en vigueur depuis le 1er octobre 2016 (LEGIARTI000032042456).

### 2.3 La présomption est réservée à la signature qualifiée : décret n° 2017-1416

Le **décret n° 2017-1416 du 28 septembre 2017** relatif à la signature électronique, en vigueur depuis le 1er octobre 2017, précise en son **article 1er** (LEGIARTI000035678046) :

> « La fiabilité d'un procédé de signature électronique est présumée, jusqu'à preuve du contraire, lorsque ce procédé met en œuvre une signature électronique qualifiée. »

Il renvoie aux articles 26, 28 et 29 du règlement eIDAS. **Conséquence directe : seule une signature qualifiée bénéficie de la présomption de fiabilité de l'article 1367.**

### 2.4 Qui doit prouver ?

- **Signature qualifiée** : le procédé est présumé fiable. C'est à celui qui conteste de renverser la présomption ; le juge apprécie si les éléments dont il dispose le justifient (article 288-1 du Code de procédure civile, en vigueur).
- **Signature simple ou avancée** : **aucune présomption**. Si la personne nie avoir signé, le juge vérifie si les conditions des articles 1366 et 1367 sont remplies (article 287 du Code de procédure civile, en vigueur). En pratique, c'est **à celui qui se prévaut de l'acte** (ici, l'organisation qui utilise ce module) de démontrer la fiabilité du procédé : identification du signataire, lien avec l'acte, intégrité. Plus généralement, « celui qui réclame l'exécution d'une obligation doit la prouver » (article 1353 du Code civil, en vigueur).

D'où l'importance capitale du **dossier de preuve** produit par ce module : c'est lui qui permettra, le cas échéant, de convaincre le juge.

**Jurisprudence récente.** Cour de cassation, troisième chambre civile, **5 mars 2026, pourvoi n° 24-21.034** (ECLI:FR:CCASS:2026:C300142, arrêt non publié au Bulletin, cassation). Un bail signé électroniquement était contesté par la personne présentée comme signataire. La cour d'appel avait jugé le bail opposable en relevant notamment qu'un « certificat de preuve » était joint à la signature et que la personne ne prouvait pas l'usurpation de son identité. La Cour de cassation casse : le juge devait rechercher si le procédé mettait en œuvre une **signature qualifiée, « seule de nature à permettre de retenir une présomption de fiabilité »**. Leçon : un dossier de preuve ne renverse pas à lui seul la charge de la preuve ; il sert à **démontrer** la fiabilité, et cette démonstration incombe à celui qui invoque la signature.

### 2.5 Liberté de la preuve et conventions de preuve

- Entre commerçants, « les actes de commerce peuvent se prouver par tous moyens à moins qu'il n'en soit autrement disposé par la loi » (article L110-3 du Code de commerce, en vigueur).
- « Les contrats sur la preuve sont valables lorsqu'ils portent sur des droits dont les parties ont la libre disposition » (article 1356 du Code civil, en vigueur). À défaut de dispositions ou de conventions contraires, le juge règle les conflits de preuve par écrit en déterminant par tout moyen le titre le plus vraisemblable (article 1368 du Code civil, en vigueur). Une **clause de convention de preuve** dans les conditions générales, par laquelle les parties reconnaissent le procédé de signature utilisé, est donc utile entre professionnels.

### 2.6 Les actes pour lesquels une forme particulière est exigée

- **Acte authentique** : il est reçu par un officier public (notaire, commissaire de justice...) ; il peut être électronique dans des conditions fixées par décret (article 1369 du Code civil, en vigueur). **Ce module ne peut pas produire un acte authentique.**
- **Actes sous signature privée relatifs au droit de la famille et des successions** : l'article 1175 du Code civil (en vigueur depuis le 1er janvier 2022) les exclut de la forme électronique prévue à l'article 1174, sauf exceptions qu'il énumère. **Ce module ne convient pas.**
- **Mention manuscrite** exigée par la loi : elle peut être apposée sous forme électronique seulement « si les conditions de cette apposition sont de nature à garantir qu'elle ne peut être effectuée que par lui-même » (article 1174 du Code civil, en vigueur). Avec une identification par e-mail seule, cette garantie est difficile à démontrer : prudence.
- Lorsqu'un texte ou un donneur d'ordre exige expressément une signature **qualifiée** (certaines procédures administratives ou juridictionnelles, par exemple), ce module ne suffit pas.

---

## 3. Tableau récapitulatif

| Niveau | Exigences | Effet juridique | Qui doit prouver la fiabilité | Usages typiques |
|---|---|---|---|---|
| **Simple** | Aucune exigence technique (eIDAS, art. 3, pt 10) ; en droit français, un « procédé fiable d'identification » (C. civ., art. 1367) | Recevable en justice, effet juridique non refusable pour sa seule forme (eIDAS, art. 25 § 1) | Celui qui s'en prévaut | Devis, bons de commande, acceptation de conditions générales, documents internes |
| **Avancée** | Les quatre exigences de l'article 26 (lien univoque, identification, contrôle exclusif avec un niveau de confiance élevé, modification détectable) | Même effet que la simple ; meilleure force de conviction devant le juge | Celui qui s'en prévaut | Contrats commerciaux, contrats de travail, baux, contrats à enjeu financier notable |
| **Qualifiée** | Avancée + certificat qualifié (art. 28) + dispositif qualifié (art. 29), par un prestataire inscrit sur une liste de confiance (art. 22) | Équivalente à la signature manuscrite (eIDAS, art. 25 § 2) ; fiabilité présumée (décret 2017-1416, art. 1er) | Celui qui conteste (présomption à renverser) | Actes à fort risque de contestation, procédures qui l'exigent |
| **Forme particulière exigée par la loi** | Acte authentique par un officier public (C. civ., art. 1369) ; actes de famille et de successions exclus de la forme électronique (C. civ., art. 1175) | Aucune signature électronique produite par l'une des parties ne suffit | — | Vente immobilière, donation, contrat de mariage, testament, etc. : passer par le professionnel compétent |

---

## 4. Où se situe CE module, honnêtement

### 4.1 Ce que fait le module

1. **Envoi** : chaque signataire reçoit par e-mail un **lien personnel** (valable 30 jours par défaut).
2. **Authentification** : un **code à usage unique** est envoyé par **e-mail** (valable 10 minutes, 5 essais au plus). Le SMS est **prévu dans le code mais non branché** : aucun fournisseur n'est fourni, il faut en ajouter un et l'activer.
3. **Lecture** : la lecture complète du document est tracée.
4. **Consentement** : une case de consentement explicite est obligatoire avant de signer.
5. **Signature** : le signataire **dessine** sa signature (à la souris, au doigt, ou sur son téléphone via un QR code à usage unique) et remplit les champs prévus (nom, date, mentions...).
6. **Plusieurs signataires** : avec ou sans ordre défini ; chacun peut **refuser** en indiquant un motif.
7. **Certificat personnel** : au moment de signer, l'**autorité de certification interne** de l'organisation (non qualifiée) délivre au signataire un certificat X.509 à son nom et à son adresse e-mail, valable **une heure**. La clé privée correspondante est générée **sur le serveur de l'organisation**, sert à signer le PDF, puis est détruite (elle n'est jamais enregistrée).
8. **Signature du PDF puis scellement** : le PDF est signé avec ce certificat personnel (signature PDF intégrée de type CMS détaché, SHA-256), puis **scellé** avec la clé de l'organisation.
9. **Journal de preuves** : chaque événement (envoi, ouverture, lecture, code, consentement, signature, refus...) est enregistré avec la date, l'adresse IP et le navigateur. Chaque entrée contient l'empreinte SHA-256 de la précédente (chaînage) et est **signée** par une clé distincte réservée au journal. La base de données refuse toute modification ou suppression des entrées.
10. **Ancrage** : chaque jour où il y a eu de l'activité, l'état du journal (empreinte de la dernière entrée et nombre d'entrées) est signé par la clé du journal, enregistré dans un fichier non modifiable, et récapitulé deux fois par mois dans un e-mail **envoyé à l'organisation elle-même**. Cela rend détectable une troncature du journal. **Aucun tiers indépendant n'intervient** dans cet ancrage.
11. **Dossier de preuve** : PDF signé, certificat de signature, journal, images des signatures, certificats, conservés en lecture seule pendant 10 ans par défaut.
12. **Vérification** : un outil vérifie, sans réseau, la signature cryptographique d'un PDF et qu'il n'a pas été modifié après la signature.

**Horodatage** : toutes les dates proviennent de **l'horloge du serveur** de l'organisation, synchronisée par NTP. **Aucune autorité d'horodatage (RFC 3161) n'est utilisée.**

**Identité** : le module prouve que la personne avait accès à la **boîte e-mail** du destinataire au moment de la signature. Il **ne vérifie aucune pièce d'identité** et n'utilise aucun moyen d'identification électronique officiel. Le nom figurant dans le certificat est celui saisi par l'expéditeur.

### 4.2 Niveau retenu : signature électronique SIMPLE

Le module satisfait sans difficulté à la définition de la signature simple (eIDAS, article 3, point 10) et vise le « procédé fiable » de l'article 1367 du Code civil, avec un dossier de preuve destiné à le démontrer.

### 4.3 Exigences de la signature avancée, une par une (article 26)

| Exigence | Situation | Commentaire |
|---|---|---|
| a) Liée au signataire de manière univoque | **Plutôt remplie** | Certificat propre à chaque signataire et à chaque document, lien personnel, code personnel. Mais ce lien repose entièrement sur l'adresse e-mail. |
| b) Permettre d'identifier le signataire | **Discutable** | Le signataire est identifié par son adresse e-mail et par un nom déclaré par l'expéditeur. Aucune vérification d'identité. Quiconque accède à la boîte e-mail peut signer. |
| c) Contrôle exclusif avec un niveau de confiance élevé | **Non remplie en l'état** | La clé du signataire est créée et utilisée sur le serveur de l'organisation, pas sur un dispositif du signataire. L'organisation, qui exploite le serveur, l'autorité interne et toutes les clés, pourrait techniquement produire une signature au nom du signataire. Le code par e-mail emprunte le même canal que le lien de signature : un seul facteur. |
| d) Modification ultérieure détectable | **Remplie** | Toute modification du PDF après signature casse la signature et le sceau ; le journal chaîné et signé rend détectables les modifications du journal. |

Conclusion : **ce module ne doit pas être présenté comme produisant une signature avancée** tant que l'exigence c) n'est pas couverte et que l'identification reste limitée à l'e-mail. Si les libellés affichés par le module (sur le certificat ou le dossier de preuve) mentionnent un autre niveau, l'organisation qui l'utilise doit les aligner sur la présente analyse.

Le scellement par la clé de l'organisation constitue un **cachet électronique** au sens de l'article 3, point 25. Selon la protection réelle de la clé (fichier protégé par mot de passe sur le serveur, ou module matériel de sécurité), il peut tendre vers les exigences du cachet avancé (article 36). Il n'est **pas qualifié** : l'autorité de certification est interne.

### 4.4 Ce qu'il faudrait ajouter pour s'approcher de la signature avancée

- **Second facteur indépendant de l'e-mail** : brancher le SMS (ou une application d'authentification) pour que le code ne passe pas par le même canal que le lien.
- **Vérification d'identité** : contrôle d'une pièce d'identité par un prestataire spécialisé, ou recours à un moyen d'identification électronique de niveau substantiel ou élevé.
- **Contrôle exclusif de la clé** : clé générée et conservée dans un dispositif sous le contrôle du signataire, ou signature à distance chez un prestataire dont le dispositif garantit ce contrôle exclusif (au lieu d'une clé créée sur le serveur de l'organisation).
- **Horodatage par un tiers** : jeton d'horodatage RFC 3161 délivré par une autorité d'horodatage, idéalement qualifiée (présomption d'exactitude, eIDAS, article 41 § 2), apposé sur chaque signature et sur les ancrages du journal.
- **Ancrage externe du journal** : dépôt périodique de l'empreinte chez un tiers indépendant (horodatage qualifié, huissier, archivage tiers).
- **Protection des clés** : clés d'autorité, de scellement et de journal dans un module matériel de sécurité (HSM), séparation des accès.
- **Format** : profil PAdES de base normalisé (ETSI) avec horodatage, pour une validation à long terme par des outils tiers.

Même avec tout cela, le module resterait au mieux **avancé**. Pour une signature qualifiée, il faut passer par un **prestataire de services de confiance qualifié** inscrit sur une liste de confiance.

---

## 5. Pour quels usages ?

### 5.1 Usages adaptés

Entre professionnels, pour des engagements courants dont l'enjeu reste proportionné :

- devis, bons de commande, accusés de réception de commande ;
- acceptation de conditions générales de vente ou de prestation ;
- contrats commerciaux courants, contrats de maintenance ou d'entretien ;
- procès-verbaux de réception de travaux ou de livraison, comptes rendus d'intervention ;
- documents internes (validations, attestations, notes de service).

Dans ces cas, la liberté de la preuve entre commerçants (article L110-3 du Code de commerce) et une clause de convention de preuve (article 1356 du Code civil) renforcent utilement la position de l'organisation.

### 5.2 Quand passer par un prestataire qualifié (ou par un professionnel)

- l'acte exige un **acte authentique** ou relève du **droit de la famille ou des successions** (voir 2.6) ;
- un texte, une administration, un donneur d'ordre public ou un partenaire **exige** une signature qualifiée ou avancée ;
- la loi exige une **mention manuscrite** ;
- l'enjeu financier est élevé ou le **risque de contestation** de la signature est réel (signataire peu connu, contexte conflictuel, risque d'usurpation d'identité) ;
- le signataire est un **consommateur** et l'organisation veut éviter tout débat sur l'identité du signataire ;
- la signature doit être reconnue avec certitude dans **un autre État membre**.

---

## 6. Conserver la preuve

Une signature simple vaut ce que vaut son dossier de preuve. Recommandations :

1. **Conserver le dossier complet** (PDF signé, journal, certificats, images des signatures) au moins pendant toute la durée où l'acte peut être contesté ; le module conserve par défaut 10 ans.
2. **Sauvegarder hors du serveur** : copies régulières sur un support ou chez un hébergeur distinct, sans modification des fichiers.
3. **Conserver les certificats publics** de l'autorité interne, de la clé de scellement et de la clé du journal, y compris après leur révocation : sans eux, les anciens documents ne peuvent plus être vérifiés.
4. **Protéger les clés privées** (mot de passe robuste, accès restreint, idéalement un HSM) et tracer qui y a accès.
5. **Garder les e-mails** de récapitulatif des ancrages et, si possible, ajouter un ancrage chez un tiers indépendant.
6. **Remettre une copie** du document signé et de son certificat à chaque signataire.
7. **Documenter le procédé** : version du code utilisée, réglages (durées, canaux d'authentification), synchronisation de l'horloge. Un juge ou un expert doit pouvoir comprendre comment la signature a été produite.
8. **Ne jamais modifier** un document signé ni le journal : toute nouvelle version doit être signée à nouveau.
9. **Prévoir une clause de convention de preuve** dans les conditions générales ou le contrat, décrivant le procédé de signature.

---

## Questions fréquentes

**Une signature produite par ce module est-elle valable ?**
Oui, au sens où elle a un effet juridique et peut être produite en justice (eIDAS, article 25 § 1). Mais en cas de contestation, l'organisation devra démontrer la fiabilité du procédé (Code civil, article 1367 ; décret n° 2017-1416, article 1er).

**Vaut-elle une signature manuscrite ?**
Non, pas automatiquement. Seule la signature qualifiée a un effet équivalent à celui de la signature manuscrite (eIDAS, article 25 § 2).

**Le certificat personnel délivré au signataire suffit-il à rendre la signature « avancée » ?**
Non. Le certificat est émis par une autorité interne, non qualifiée, et la clé est créée sur le serveur de l'organisation : l'exigence de contrôle exclusif par le signataire (article 26, point c) n'est pas couverte.

**Que se passe-t-il si quelqu'un a piraté la boîte e-mail du signataire ?**
Il peut signer à sa place. Le dossier de preuve montrera l'adresse IP, le navigateur et l'horaire, ce qui peut aider à établir les faits, mais ne prouve pas l'identité de la personne physique. C'est la principale limite du module ; un second facteur et une vérification d'identité la réduisent.

**La date indiquée fait-elle foi ?**
Elle provient de l'horloge du serveur de l'organisation. Elle est recevable, mais contestable, car aucun tiers ne la garantit. Seul un horodatage qualifié est présumé exact (eIDAS, article 41 § 2).

---

## Petit lexique

- **Certificat (X.509)** : fichier qui associe une clé publique à une identité (nom, adresse e-mail) et qui est signé par une autorité de certification.
- **Autorité de certification interne** : autorité créée et gérée par l'organisation elle-même, sans contrôle extérieur. Elle n'est inscrite sur aucune liste de confiance.
- **Empreinte (SHA-256)** : résumé mathématique unique d'un fichier ; la moindre modification du fichier change l'empreinte.
- **Scellement** : signature apposée par l'organisation sur le document final pour en garantir l'origine et l'intégrité (cachet électronique).
- **Journal chaîné** : liste d'événements dans laquelle chaque entrée contient l'empreinte de la précédente, de sorte qu'une modification casse la chaîne.
- **Ancrage** : enregistrement daté de l'état du journal, qui permet de détecter plus tard la suppression d'entrées.
- **Horodatage RFC 3161** : jeton délivré par une autorité d'horodatage tierce, qui atteste qu'un document existait à une date donnée.
- **PAdES** : famille de formats normalisés de signature intégrée dans un fichier PDF.

---

## 7. Avertissement

Ce document est une **information générale**, établie à partir des textes en vigueur au 20 décembre 2026. Il **ne constitue pas un conseil juridique**. Chaque situation (nature de l'acte, qualité des parties, montant, pays) peut appeler une analyse différente : consultez un avocat ou un juriste pour un usage précis. Les textes et la jurisprudence évoluent : vérifiez leur version en vigueur au moment où vous lisez ce document.

Ce module est distribué sous **licence MIT**, **« fourni tel quel »** (*as is*), sans garantie d'aucune sorte, expresse ou implicite. Les auteurs ne peuvent être tenus responsables d'aucun dommage ni d'aucune conséquence juridique liés à son utilisation. L'organisation qui l'intègre reste seule responsable de sa configuration, de son exploitation, de la sécurité de ses clés et de la conservation des preuves.

---

## Références

**Union européenne** (version consolidée CELEX 02014R0910-20241018, consultée sur EUR-Lex)

- Règlement (UE) n° 910/2014 du 23 juillet 2014 (eIDAS), modifié par le règlement (UE) 2024/1183 du 11 avril 2024 : article 3 (points 10, 11, 12, 20, 24, 25, 26, 33), article 22, article 25, article 26, articles 28 et 29, articles 35 à 40, articles 41 et 42.

**France** (Légifrance, versions en vigueur)

- Code civil : articles 1174, 1175, 1353, 1356, 1366, 1367, 1368, 1369.
- Code de procédure civile : articles 287 et 288-1.
- Code de commerce : article L110-3.
- Décret n° 2017-1416 du 28 septembre 2017 relatif à la signature électronique, article 1er.
- Cour de cassation, 3e chambre civile, 5 mars 2026, n° 24-21.034, ECLI:FR:CCASS:2026:C300142.
