# Déploiement Cloudflare Workers + D1 (gratuit, sans carte bancaire)

Ce guide remplace Oracle Always Free lorsque la carte bancaire n’est pas
disponible. Le front, la PWA, les parcours et les routes `/api/...` restent
identiques. Seuls le serveur et son stockage changent :

| Élément | Avant (Node) | Après (Cloudflare) |
|---|---|---|
| API | Express sur `127.0.0.1:8787` | Worker sur `https://<nom>.<compte>.workers.dev` |
| Base serveur | SQLite `server/data/registre.db` | D1 `rhconnect-lite` |
| Clés Google | fichiers JSON dans `server/data/comptes-service/` | D1, chiffrées AES-256-GCM |
| HTTPS / en-têtes | Caddy | Cloudflare |
| Coût | VM gratuite mais carte requise | 0 €, sans carte |

Le plan gratuit Workers comprend 100 000 requêtes par jour, 10 ms de CPU par
requête, 5 Go de stockage D1, 5 millions de lignes lues et 100 000 lignes
écrites par jour. Pour une équipe qui pointe quelques fois par jour, la marge
est très large.

---

## 1. Prérequis

- Un compte Cloudflare gratuit (aucune carte bancaire).
- Node.js 22 ou plus récent.
- Le dépôt RHConnect Lite à jour.

```powershell
npm install
npx wrangler login
```

`wrangler login` ouvre le navigateur et demande l’autorisation du compte
Cloudflare. Aucun paiement n’est demandé.

---

## 2. Créer la base D1

```powershell
npx wrangler d1 create rhconnect-lite
```

La commande affiche un bloc `database_id`. Reportez-le dans `wrangler.toml`, à
la place de `00000000-0000-0000-0000-000000000000` :

```toml
[[d1_databases]]
binding = "DB"
database_name = "rhconnect-lite"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
migrations_dir = "worker/migrations"
```

Puis appliquez le schéma :

```powershell
npm run cloudflare:d1:migrate
```

Cette commande crée les tables `configuration`, `installations`,
`pointages_sync`, `evenements_sync`, `affectations_comptes`, `comptes_service`,
`journal` et `tentatives`. Elle est idempotente.

---

## 3. Chiffrer les clés des comptes de service

Les fichiers JSON des comptes Google ne peuvent pas être lus depuis un Worker.
Ils sont donc stockés dans D1, chiffrés avec un secret que seul le Worker
possède.

### 3.1 Générer le secret

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Conservez la valeur affichée. Enregistrez-la sur le Worker :

```powershell
npx wrangler secret put CLE_CHIFFREMENT
```

Collez la valeur quand Wrangler la demande. Ne la mettez jamais dans
`wrangler.toml`, dans Git ou dans un message.

### 3.2 Produire le SQL chiffré

Placez vos clés dans `server/data/comptes-service/` (un fichier `.json` par
compte), puis :

```powershell
$env:CLE_CHIFFREMENT = "<la même valeur base64>"
npm run cloudflare:importer-comptes
npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-comptes.sql
```

Le script :

- lit chaque JSON, vérifie `client_email` et `private_key` ;
- chiffre le fichier complet en AES-256-GCM ;
- écrit `worker/import-comptes.sql`, ignoré par Git ;
- affiche l’e-mail de chaque compte importé.

Le SQL ne contient que du chiffré. Sans `CLE_CHIFFREMENT`, un export de D1 ne
permet pas de reconstituer les clés.

### 3.3 Partager les classeurs

Le Wizard affiche l’e-mail du compte attribué via
`GET /api/config/public?spreadsheet_id=…`. Le client doit partager son classeur
en **Éditeur** avec cette adresse, puis lancer le test dans `/configurer`.

Chaque classeur garde le même compte de service à vie. Ajouter une nouvelle clé
ne casse pas les classeurs déjà attribués.

---

## 4. Migrer le registre local (facultatif)

Si `server/data/registre.db` contient déjà des installations, des pointages ou
des affectations, exportez-les vers D1 :

```powershell
npm run cloudflare:exporter-registre
npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-registre.sql
```

L’export conserve :

- la configuration historique (pour la reprise du premier poste) ;
- les installations et leurs empreintes de jeton ;
- les pointages déjà synchronisés ;
- les affectations de comptes (nom de fichier normalisé) ;
- les 5 000 dernières entrées du journal.

Il ne contient aucune clé Google : celles-ci passent par l’étape 3.

---

## 4 bis. Tester en local avant de publier

`wrangler dev` simule le Worker et D1 sur la machine, sans toucher au compte
Cloudflare. Créez un fichier `.dev.vars` (ignoré par Git) :

```dotenv
CLE_CHIFFREMENT=<la même valeur base64>
RHCL_SHEETS_TEST=0
```

Puis appliquez le schéma et les données en local :

```powershell
npx wrangler d1 migrations apply rhconnect-lite --local
npx wrangler d1 execute rhconnect-lite --local --file=worker/import-comptes.sql
# facultatif : registre existant
npx wrangler d1 execute rhconnect-lite --local --file=worker/import-registre.sql
npm run cloudflare:dev
```

L’API locale répond sur `http://127.0.0.1:8787`, comme l’API Node. Pour éviter
d’écrire réellement dans Google pendant un essai, mettez `RHCL_SHEETS_TEST=1` :
les pointages sont alors explicitement refusés (`503 mode_test_local`).

---

## 5. Déployer

```powershell
npm run cloudflare:deploy
```

La commande construit le front (`dist/`), puis publie le Worker et les fichiers
statiques. Wrangler affiche l’URL publique, du type :

```
https://rhconnect-lite.<compte>.workers.dev
```

Ouvrez cette URL : `/` doit s’afficher sans session, et `/configurer` doit
s’ouvrir automatiquement tant que le poste n’est pas configuré.

### Déploiement actuel

| Élément | Valeur |
|---|---|
| URL publique | `https://rhconnect-lite.walterfalisco.workers.dev` |
| Compte | `Walterfalisco@gmail.com's Account` |
| D1 | `rhconnect-lite` — `d9fecd15-5790-4da3-a801-4ea3a801f4df` (WEUR) |
| Secret | `CLE_CHIFFREMENT` enregistré (valeur conservée hors du dépôt) |
| Dernière vérification | 30/11/2026 : santé, COOP/COEP, absence de `304`, écriture puis suppression d’une ligne d’essai, pointage réel A:H + `Synthèse` |

Après chaque `wrangler deploy`, la nouvelle version remplace la précédente :
les secrets et la base D1 sont conservés.

### Domaine personnalisé (facultatif)

Dans le tableau de bord Cloudflare : Workers & Pages → `rhconnect-lite` →
Settings → Domains & Routes → Add custom domain. Un domaine déjà hébergé chez
Cloudflare ne coûte rien de plus.

---

## 6. Vérifications après déploiement

### 6.1 Santé de l’API

```powershell
Invoke-RestMethod https://<votre-url>/api/sante
```

Réponse attendue :

```json
{ "ok": true, "service": "rhconnect-lite", "hebergement": "cloudflare-workers" }
```

### 6.2 Configuration publique

```powershell
Invoke-RestMethod "https://<votre-url>/api/config/public?spreadsheet_id=VOTRE_ID"
```

`compte_service` doit afficher l’e-mail du compte importé, et `mode_test` doit
valoir `false`.

### 6.3 En-têtes COOP/COEP

```powershell
curl.exe -I https://<votre-url>/
```

Vérifiez la présence de :

```
cross-origin-opener-policy: same-origin
cross-origin-embedder-policy: require-corp
```

Sans ces en-têtes, SQLite WASM et OPFS ne démarrent pas.

### 6.4 Jamais de 304 sur le worker SQLite

```powershell
curl.exe -I https://<votre-url>/workers/sqlite-worker.js `
  -H "If-None-Match: W/\"test\"" `
  -H "If-Modified-Since: Wed, 21 Oct 2015 07:28:00 GMT"
```

La réponse doit être `200`, avec `cache-control: no-store`. Le Worker retire les
en-têtes conditionnels avant de servir `/workers/*` et `/vendor/sqlite/*`, puis
supprime `ETag` et `Last-Modified` pour empêcher toute revalidation future.

### 6.5 Isolation multi-client

1. Configurez le poste A avec le classeur A : test réussi, pointage de bout en
   bout.
2. Ouvrez un navigateur ou un profil neuf (nouveau jeton d’installation) et
   configurez le classeur B.
3. Vérifiez que l’export de A ne contient que ses lignes, et inversement.
4. Sans en-tête `X-RHConnect-Installation`, l’API doit répondre
   `400 jeton_installation_invalide`.
5. Avec un jeton valide mais non configuré :
   `403 installation_non_configuree`.

### 6.6 Fonctionnement hors connexion

| Question | Réponse |
|---|---|
| Configurer le classeur hors connexion ? | **Non.** Le wizard teste réellement l’écriture Google (`POST /api/sheets/test`). La configuration se fait une fois, en ligne. |
| Pointer hors connexion ? | **Oui.** Le pointage écrit dans SQLite local (OPFS) et dans la file `sync_queue`. Aucun appel réseau n’est nécessaire. |
| L’application démarre-t-elle hors connexion ? | **Oui**, après une visite en ligne. Le service worker met en cache le shell, **tous les bundles hachés** (via `dist/precache-manifest.json`), le worker SQLite, le WASM et les modèles face-api. |
| Le pointage est-il perdu ? | **Non.** Il reste en file locale et part au retour du réseau (au lancement, toutes les heures, et sur l’événement `online`). |
| Comment le personnel le sait-il ? | Un **bandeau d’état** s’affiche en haut de l’écran de pointage : « Hors connexion — 3 pointages en attente » hors ligne, ou « 3 pointages en attente » en ligne. Il indique aussi les échecs et propose « Synchroniser maintenant » dès que le réseau est revenu. Le compteur vient de `sync_queue WHERE synced_at IS NULL` (lecture SQLite locale, polling 20 s + événements `online`/`offline`/`focus`/`rhcl:file-change`). |
| Fermeture de l’onglet avec des pointages non synchronisés ? | Chrome affiche une **confirmation de fermeture** (`beforeunload`), car les lignes ne sont encore que dans la base locale. Le texte du dialogue est imposé par le navigateur. L’avertissement est retiré dès que la file est vide. |
| Limite hors connexion | **50 pointages non synchronisés** : au-delà, l’écran de pointage se bloque jusqu’à une synchronisation réussie. |
| Anti-triche | L’horloge du poste ne peut pas reculer de plus de 5 minutes par rapport à la dernière heure serveur connue. |
| Après extinction du PC ? | **Oui**, la base OPFS est sur disque : elle survit à la fermeture du navigateur et au redémarrage du poste. |
| Risque restant | L'application demande `navigator.storage.persist()`. Si Chrome refuse (poste peu utilisé, stockage très bas), la base locale peut être évincée. L'application n'expose plus d'export manuel `.db` : conservez la PWA installée et un profil navigateur stable. |

Vérification manuelle :

1. Ouvrez l’URL une fois en ligne, laissez le service worker s’installer.
2. DevTools → *Application* → *Cache Storage* : `rhconnect-lite-v11` doit lister
   `/assets/index-*.js`, `index-*.css`, le chunk `jsQR-*.js`, le worker SQLite,
   le WASM et les modèles face-api.
3. DevTools → *Network* → *Offline*, puis rechargez : l’écran de pointage doit
   s’afficher, pas de page blanche.
4. Pointez : le bandeau indique « Hors connexion — 1 pointage en attente »
   sans quitter l’écran de pointage. La ligne apparaît aussi dans **Pointages**
   (statut « en attente ») et part dans le Sheet dès le retour du réseau.
5. Tentez de fermer l’onglet : Chrome demande confirmation. Le bandeau
   disparaît et l’avertissement cesse dès que la file locale est vide.

---

## 7. Fonctionnement interne

### Routes

| Route | Rôle |
|---|---|
| `GET /api/sante` | Santé, sans jeton |
| `GET /api/config/public` | E-mail du compte de service, sans jeton |
| `POST /api/sheets/test` | Écrit puis supprime une ligne d’essai |
| `GET /api/sheets/connexion` | Preuve de connexion de l’installation |
| `POST /api/pointages` | Journal A:H + onglet `Synthèse` |
| `GET /api/client/export` | Lignes A:H de cette installation |

Toutes les routes sauf `/api/sante` et `/api/config/public` exigent
`X-RHConnect-Installation`.

### Limiteur de débit

Le compteur est stocké dans D1 (`tentatives`) et clé par empreinte de jeton, pas
par IP. Plusieurs postes derrière le même NAT gardent donc chacun leurs 20
requêtes par minute. Sans jeton valide, le compteur retombe sur l’IP
`CF-Connecting-IP`.

### Clés Google

Le Worker signe un JWT RS256 avec WebCrypto, l’échange contre un jeton OAuth
Google, puis appelle l’API Sheets. Le jeton OAuth est mis en cache par isolate
pendant environ une heure. Aucune bibliothèque Node n’est nécessaire.

### Fichiers statiques

Cloudflare sert `dist/` directement. Le Worker n’intercepte que :

- `/api/*` ;
- `/workers/*` ;
- `/vendor/sqlite/*`.

Les deux derniers sont servis sans revalidation conditionnelle pour éviter le
`304` qui casse le chargement du worker SQLite dans Chrome. Le fichier
`public/_headers` applique COOP/COEP à tous les fichiers statiques.

Le plugin `manifestePrecache()` (`vite.config.ts`) écrit
`dist/precache-manifest.json` avec la liste des bundles hachés. Le service
worker lit ce manifeste à l’installation : un premier démarrage hors connexion
fonctionne donc sans seconde visite. Les requêtes de cache utilisent
`ignoreVary`, sinon un `Vary: Origin` ajouté par un intermédiaire renverrait un
bundle pourtant en cache vers le réseau.

---

## 8. Limites et points d’attention

- **10 ms de CPU par requête** sur le plan gratuit. L’API est légère ; les
  appels Google sont majoritairement de l’attente réseau, pas du CPU.
- **Pas de fichiers locaux** : tout ce qui était dans `server/data/` doit être
  importé dans D1 (clés chiffrées, registre).
- **Sauvegardes** : D1 propose des exports. Faites
  `npx wrangler d1 export rhconnect-lite --remote --output=sauvegarde.sql` avant
  toute opération sensible.
- **Mode test** : `RHCL_SHEETS_TEST=1` refuse explicitement les écritures. Ne
  le mettez jamais dans `[vars]` en production ; laissez `"0"`.
- **Comptes de service** : le quota Google est de 100 comptes par projet. Ne
  supprimez jamais une clé déjà attribuée à un classeur.
- **Badge seul** : la règle métier reste côté client (visage **et** empreinte
  enregistrés). Le serveur ne peut pas vérifier la biométrie, qui reste dans la
  base locale du poste.
- **Usage commercial** : le plan gratuit Cloudflare est autorisé pour ce type
  d’application. Si le trafic dépasse les limites, le plan payant Workers
  commence à 5 $/mois et demande une carte.

---

## 9. Dépannage

| Symptôme | Cause probable | Correction |
|---|---|---|
| `Secret CLE_CHIFFREMENT manquant` | Secret non créé | `npx wrangler secret put CLE_CHIFFREMENT` |
| `Clé du compte … illisible` | Secret différent de celui de l’import | Réimportez les clés avec le secret actuel |
| `Aucun compte de service disponible` | Étape 3 non exécutée | `npm run cloudflare:importer-comptes` puis import D1 |
| `sheet_inaccessible` | Classeur non partagé avec le compte | Partager en Éditeur avec l’e-mail affiché |
| `jeton_installation_invalide` | Poste pas encore configuré | Ouvrir `/configurer` |
| `installation_non_configuree` | Jeton inconnu du serveur | Refaire le test du classeur |
| COOP/COEP absents | `_headers` non déployé | Vérifier `dist/_headers` après `npm run build` |
| SQLite WASM ne démarre pas | Réponse 304 ou en-têtes manquants | Tester `/workers/sqlite-worker.js` (section 6.4) |
| `No access to the specified resource` au déploiement | Token sans `Account → Workers Scripts → Edit` | Recréer le token avec ce droit, ou `npx wrangler login` |

Pour suivre les erreurs en direct :

```powershell
npx wrangler tail rhconnect-lite
```
