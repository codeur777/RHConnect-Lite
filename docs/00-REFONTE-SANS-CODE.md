# Refonte sans code client — référence actuelle

Ce document remplace les sections des documents historiques qui décrivaient le
code client, la licence Ed25519, le registre `clients` et les endpoints
`/api/licence` ou `/api/config/client`. Ces éléments sont **supprimés**.

## Nouveau parcours

1. `/` est accessible sans session.
2. Si le poste n'est pas configuré, `/configurer` ouvre directement l'assistant :
   - **Étape 1 — Google Sheet** : lien ou identifiant, nom de l'onglet, type d'appareil ;
   - **Étape 2 — Compte Admin** : nom, prénom, e-mail et mot de passe.
3. Le bouton « Paramètres / Administration » demande l'e-mail et le mot de passe Admin.

Aucun code n'est saisi, vérifié, stocké ou transmis. Il n'y a plus de blocage
« licence », plus de réactivation par code et plus de préconfiguration par code.

### Partir d'une ancienne configuration (restauration `.db`)

L'écran `/configurer` propose en haut à droite **« Partir d'une ancienne
configuration ? »**, y compris lorsque le poste est déjà configuré :

1. l'utilisateur choisit le fichier `presence-local.db` exporté depuis
   **Paramètres → Sauvegarde locale** ;
2. l'application remplace la base locale, puis inspecte la configuration, le
   compte Admin, les compteurs, les doublons et les liens entre les tables ;
3. les champs Google Sheet (lien, onglet, type d'appareil) sont préremplis et
   restent modifiables ;
4. le bouton **« Tester le Google Sheet et restaurer »** vérifie réellement
   l'écriture dans le classeur **et** la conformité de la base ;
5. en cas de succès, le poste repasse à `etat_installation = installe`, le
   journal est complété et l'application recharge `/` avec toutes ses
   fonctionnalités. En cas d'échec, le poste reste en
   `restauration_en_attente` : il ne peut pas être utilisé avant un test réussi.

Une copie locale peut aussi être programmée dans **Paramètres → Copie
automatique de la base** : choisir un dossier une seule fois, puis le poste écrit
chaque matin (06:00 par défaut, heure modifiable) un fichier
`presence-local-AAAA-MM-JJ.db` dans `RHConnect-Lite-Sauvegardes`. La section
Paramètres indique le dossier choisi, la dernière copie et la prochaine copie.
Le bouton manuel « Télécharger la base » reste inchangé.

Limite : l'écriture automatique dans un dossier exige Chrome/Edge et une
autorisation donnée une fois lors du choix du dossier ; elle fonctionne lorsque
RHConnect Lite est ouvert, avec rattrapage à la prochaine ouverture si le poste
était éteint. Le navigateur ne révèle pas le chemin absolu du dossier, seulement
son nom.

Tant que le test n'est pas validé, la base d'avant l'import est conservée en
mémoire par le worker SQLite et peut être remise en place en abandonnant
l'opération. Un rechargement du navigateur perd cette sauvegarde temporaire :
la configuration déjà importée reste alors en attente et doit être reprise puis
testée. La clé AES biométrique n'étant pas dans le `.db`, les modèles importés
sur un autre navigateur sont signalés comme illisibles et devront être
ré-enrôlés.

L'employé est créé avec son nom, son e-mail et son poste, **sans mot de passe**
et **sans biométrie obligatoire**. Il pointe avec le QR de son badge, puis avec
le visage ou l'empreinte enregistrés par l'Admin. Seul le compte Admin possède
un mot de passe et peut ouvrir une session.

## Enrôlement biométrique (Admin)

L'enrôlement se fait depuis la liste des employés de l'administration, avec le
bouton « Gérer la biométrie » de chaque ligne, la popup « Modifier » de l'employé
(identité, e-mail, poste, actif) et directement sur la page de création d'un
employé juste après sa création :

- la popup propose « Enregistrer le visage » et « Enregistrer l'empreinte » ;
- une modalité déjà enregistrée peut être remplacée après confirmation explicite :
  l'ancien modèle chiffré est supprimé et remplacé, sans jamais conserver les
  deux versions ;
- le bouton de ligne reste actif même lorsque le visage **et** l'empreinte sont
  complets, pour permettre le remplacement ou la réinitialisation ;
- l'employé peut être créé sans biométrie, puis enrôlé plus tard ;
- aucune biométrie n'est ajoutée depuis l'écran de pointage.

Le visage utilise trois poses (descripteurs chiffrés, aucune photo conservée) ;
l'empreinte utilise le lecteur USB via l'agent local `RHConnectAgent`. Aucun
capteur biométrique de l'appareil (WebAuthn) n'est utilisé.

## Vivacité et chiffrement biométrique

- Au pointage, la reconnaissance faciale demande simplement de **placer son
  visage face à la caméra** ; aucun défi de pose gauche/droite n'est imposé.
  La vivacité reste vérifiée à l'enrôlement par les trois poses enregistrées.
  Limite : une vidéo préparée ou un masque 3D ne sont pas détectés au pointage ;
  seul un SDK de vivacité certifié (payant) irait plus loin.
- Les modèles sont chiffrés en AES-GCM avec une clé non extractible conservée
  dans IndexedDB. Aucune image ni photo n'est stockée.
- La clé **n'est pas incluse dans l'export `presence-local.db`**. Restaurer la
  base sur un autre navigateur via **« Partir d'une ancienne configuration ? »**,
  changer d'origine (URL de preview Cloudflare, changement de domaine) ou
  effacer les données du site rend les modèles illisibles.
- L'application ne recrée jamais silencieusement une clé absente : les modèles
  concernés sont signalés « illisibles » (rouge) dans la liste, les paramètres
  et le pointage. L'Admin doit les réinitialiser puis ré-enrôler l'employé. Un
  modèle illisible n'empêche pas d'identifier les autres employés.
- Le pointage badge ne dépend pas des biométries : il exige une capture photo
  et reste « à valider » par l'Admin (comparaison avec la photo de référence).
- L'URL et le jeton de l'agent d'empreinte sont stockés dans le `localStorage`
  du navigateur (`rhcl_agent_url`, `rhcl_agent_token`), jamais dans Git. En
  production, un agent en mode `simulation` est refusé.

## Pointage par badge

Le premier clic sur « Scanner le badge QR » ouvre directement la caméra. Une
fois le badge reconnu, la capture photo est **obligatoire** : sans elle, aucun
pointage n'est enregistré. Le pointage est écrit avec `methode = "badge"` et
`statut_validation = "a_valider"`, indépendamment des biométries enrôlées.

L'Administrateur compare la capture avec la photo de référence de l'employé :
validation (ligne Sheet normale, pointage ajouté à la Synthèse, capture
supprimée) ou rejet (ligne Sheet et pointage local supprimés, journalisés).
Si la photo de référence manque, la validation est bloquée.

La règle est appliquée dans `enregistrerPointage()` (base locale) avant toute
écriture, et le serveur accepte `methode = "badge"` dans les pointages
synchronisés. Le mode utilisé est conservé dans la colonne « Méthode » du Sheet
et de l'export XLSX (`Badge`).

## Plusieurs clients sur une seule API

Une seule VM Oracle peut servir plusieurs clients. Chaque poste génère
automatiquement un **jeton d'installation** aléatoire (32 octets, base64url)
qu'il conserve dans sa base locale `meta` sous la clé `installation_token`.
Ce n'est pas un code saisi par l'utilisateur : il n'apparaît dans aucun écran.

Le poste transmet ce jeton dans l'en-tête HTTPS
`X-RHConnect-Installation`. Le serveur n'en conserve que l'empreinte SHA-256
dans la table `installations`, associée au classeur et à l'onglet choisis par
ce poste. Résultat :

- chaque client configure **son propre Google Sheet** dans `/configurer` ;
- les pointages sont écrits dans **le classeur de leur installation**, jamais
  dans celui d'un autre client ;
- `/api/client/export` ne renvoie que les lignes de l'installation appelante ;
- un poste déjà installé avant l'ajout du multi-client récupère automatiquement
  son classeur historique lors de sa première synchronisation.

Plusieurs postes d'un même client peuvent viser le même classeur : il suffit
d'indiquer le même lien et le même onglet sur chaque poste. Le serveur accepte
plusieurs jetons distincts pointant vers un même Sheet.

## Un compte de service Google par client

L'isolation des données dans l'application vient du jeton d'installation. Pour
aussi limiter l'accès Google lui-même, chaque classeur est associé à **son propre
compte de service** :

- les clés JSON sont déposées dans `server/data/comptes-service/` sur le serveur
  (jamais dans le navigateur, jamais dans Git) ;
- le serveur attribue un compte à chaque classeur et conserve cette affectation
  dans la table `affectations_comptes` : elle ne change plus, même si on ajoute
  des comptes ensuite ;
- `GET /api/config/public?spreadsheet_id=…` renvoie l'e-mail à partager pour CE
  classeur ; le Wizard l'affiche dès que le lien est saisi, sans demande
  d'identifiant client ;
- le test d'écriture, l'écriture des pointages et la Synthèse utilisent tous la
  clé du compte attribué à ce classeur ;
- la clé historique `google-service-account.json` reste acceptée : une
  installation existante continue de fonctionner sans migrer son classeur.

Les comptes de service sont créés dans la Console Google Cloud, puis leurs clés
sont chiffrées et importées dans D1 selon [09-CLOUDFLARE.md](./09-CLOUDFLARE.md),
§ 3.2. Attention au quota Google par défaut de 100 comptes de service par projet.

## API (code-free)

Sauf `/api/sante` et `/api/config/public`, ces endpoints exigent l'en-tête
`X-RHConnect-Installation` (jeton généré localement). Sans en-tête valide :
`400 jeton_installation_invalide` ; avec un jeton inconnu :
`403 installation_non_configuree`.

| Endpoint | Rôle |
|---|---|
| `GET /api/sante` | santé du proxy |
| `GET /api/config/public` | compte de service (celui du classeur si `?spreadsheet_id=` est fourni), colonnes A:H et colonnes Synthèse |
| `POST /api/sheets/test` | test d'écriture réel puis suppression de la ligne d'essai ; enregistre le classeur de cette installation |
| `GET /api/sheets/connexion` | ping sans écriture de ligne |
| `POST /api/pointages` | écriture des pointages en file, déduplication par ID |
| `GET /api/client/export` | lignes A:H déjà synchronisées par cette installation |

Les anciens endpoints `/api/licence`, `/api/licence/cle-publique` et
`/api/config/client` répondent maintenant `404`.

## Google Sheets

Le journal reste en 8 colonnes A:H :

`Horodatage | Poste | Type | Méthode | Identité | Statut | ID | Synchronisé le`

La colonne B n'est plus `Code client` mais `Poste`. L'onglet `Synthèse` garde
ses 16 colonnes avec heures, méthodes, retards et case rouge.

Les clés JSON des comptes de service restent côté serveur dans
`server/data/comptes-service/` (ou, pour l'ancienne installation, dans
`server/data/google-service-account.json` / `GOOGLE_SERVICE_ACCOUNT_KEY`).
Le navigateur ne reçoit jamais une clé, seulement l'adresse e-mail publique du
compte à partager.

## Badges QR

La charge normale est `RHCL:<jeton>`. Le jeton aléatoire reste stocké uniquement
sous forme d'empreinte SHA-256. Les anciens badges `RHCL:<code>:<jeton>` sont
encore acceptés, mais le segment `code` est ignoré : aucune comparaison n'est
faite avec un identifiant client.

## Contrôles locaux conservés

Ils sont lus dans la table SQLite locale `meta` (plus de table `licence`) :

- `date_max_vue` / `heure_serveur_sync` : anti-recul d'horloge (tolérance 5 min) ;
- `compteur_non_sync` : refus au-delà de 50 pointages non synchronisés ;
- `derniere_connexion_sheets` : information de diagnostic.

La migration v6 du worker transfère ces valeurs depuis l'ancienne table
`licence` avant de supprimer celle-ci. Elle dédoublonne aussi `biometries` et
ajoute l'index unique `(utilisateur_id, type)` : une seule biométrie par
employé et par modalité. Le registre serveur supprime les tables `clients`,
`pointages_recus` et `evenements` après avoir conservé le classeur déjà validé
et les lignes synchronisées dans les nouvelles tables code-free.

## Hébergement

L’ancien déploiement Oracle Always Free (Node.js/systemd/Caddy) a été abandonné
avec le dossier `deploy/`. La production utilise Cloudflare Workers + D1 :
voir [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).
