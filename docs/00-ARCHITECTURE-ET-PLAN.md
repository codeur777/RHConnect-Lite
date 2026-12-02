> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Depuis la refonte biométrie, l'enrôlement se fait **uniquement côté Admin** (liste des employés), sans code d'activation et sans capteur biométrique de l'appareil (WebAuthn). Les descriptions ci-dessous antérieures à cette refonte sont conservées comme historique ; le comportement actuel est décrit dans [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).

# RHConnect Lite — Architecture & plan de travail en 5 étapes

> **Statut** : architecture validée. Les 5 étapes sont implémentées (voir `docs/01-ETAPE-1.md` à `docs/05-ETAPE-5.md`) ; détail déploiement dans `docs/INSTALLATION.md`, `docs/GUIDE-SHEETS.md` et `docs/RUNBOOK.md`.
> **Date** : 26 novembre 2026.
> **Périmètre** : uniquement `RHConnect Lite/`. Aucune modification de `presence-test/` ni de `presence-saas/`.
> **Point de départ** : template TailAdmin React 19 + TypeScript + Tailwind CSS v4 + Vite (`package.json` → `tailadmin-react` v2.3.0).

---

## 0. Clarifications à trancher avant de coder

La consigne contenait quelques tensions apparentes. Les décisions ci-dessous ont été validées ; elles conditionnent les étapes 1, 2 et 5.

| # | Tension dans la consigne | Décision proposée |
|---|---|---|
| 1 | « Suppression de l'éditeur et de l'administrateur configurateur » **mais** « le code client est créé par l'éditeur dans un registre en ligne » | Le registre en ligne est un **outil interne à nous** (côté plateforme), pas un rôle de la PWA client. Dans la PWA, on ne garde que **deux profils** : **Admin** (alias Superadmin, créé à l'installation) qui crée les employés avec leur e-mail et leur poste, et **Employé** qui ne fait que pointer avec son badge (aucun mot de passe employé). Les rôles « éditeur » et « configurateur » disparaissent. |
| 2 | « PWA utilisable hors ligne » **mais** « l'application doit forcément être connectée » | **Connexion obligatoire à l'installation et à la configuration** (PWA, HTTPS, validation du code, test Sheet). Ensuite, **tolérance hors ligne** avec file locale SQLite, mais **blocage total à 14 jours** sans connexion Sheets réussie. |
| 3 | « Écrit directement dans un Google Sheet » | Écriture **via un backend proxy** avec compte de service : la clé JSON reste sur notre serveur, jamais dans le navigateur. Le classeur appartient au client et nous est partagé en **Éditeur**. C'est la seule option « sérieuse et réelle ». |
| 4 | « SQLite WASM ou IndexedDB » | **SQLite WASM + OPFS SAHPool dans un Web Worker**. Vrai fichier `.db`, exportable/importable. Limite connue : **une seule PWA ouverte par poste** sur la même origine. |
| 5 | « Export Excel à partir des données enregistrées » | Export **côté client** (ExcelJS navigateur) pour fonctionner même hors ligne. Un export serveur est ajouté en complément à l'étape 5. |
| 6 | Biométrie « visage + empreinte USB » | Le lecteur USB impose un **agent local** (étape 4). Le mobile utilise le visage. Les modèles ne quittent jamais le poste et sont enrôlés par l'Admin. |
| 7 | Rôles | **Deux profils seulement** (décision validée) : **Admin = Superadmin**, une seule et même personne créée à l'installation. Elle crée les employés (e-mail, poste, etc.) et peut tout administrer. L'**Employé** ne fait que pointer. Aucun admin limité, ni création d'administrateurs secondaires. |

---

## 1. Vue d'ensemble de l'architecture

```mermaid
flowchart LR
    subgraph POSTE["Poste client (PWA installée)"]
        UI["React 19 / Tailwind<br/>Dashboard + 4 boutons flottants + ⚙️"]
        W["Web Worker<br/>SQLite WASM / OPFS SAHPool"]
        CRYPTO["WebCrypto<br/>Ed25519 · PBKDF2 · AES-GCM"]
        AG["Agent local (PC seulement)<br/>SDK lecteur → localhost + token"]
        UI <--> W
        UI <--> CRYPTO
        UI <-->|"WebSocket/HTTP localhost"| AG
    end

    subgraph PLATEFORME["Notre site public (HTTPS)"]
        API["API /registre<br/>codes signés Ed25519"]
        SHEETS["Proxy Google Sheets<br/>compte de service côté serveur"]
        BDD[("SQLite serveur<br/>clients · événements · journal")]
        API <--> BDD
        SHEETS <--> BDD
    end

    GS[("Google Sheet du client<br/>partagé en Éditeur")]

    UI -->|"1. valider code + licence signée"| API
    UI -->|"2. pointages / Excel"| SHEETS
    SHEETS -->|"3. écriture A:H"| GS
```

**Principe directeur** : le poste est **autonome pour pointer** (SQLite local), mais **dépendant de la plateforme pour exister** (licence signée) et **de Google Sheets pour rester actif** (contrôle des 14 jours).

---

## 2. Modèles de données

### 2.1 Base locale (SQLite WASM / OPFS) — `presence-local.db`

| Table | Colonnes clés | Rôle |
|---|---|---|
| `meta` | `cle`, `valeur` | version du schéma, identifiant du poste, état d'installation, `derniere_connexion_sheets` |
| `licence` | `code_client`, `statut`, `expire_le`, `charge_utile`, `signature`, `verifie_le`, `date_max_vue`, `heure_serveur_sync`, `compteur_non_sync` | cache de la licence signée + anti-triche |
| `configuration` | `spreadsheet_id`, `sheet_name`, `type_appareil`, `cree_le` | config du client (une seule par poste) |
| `utilisateurs` | `id`, `nom`, `prenom`, `matricule`, `email`, `pass_hash`, `sel`, `role` (`admin` ou `employe`), `poste_id`, `statut_biometrie`, `code_activation_hash`, `actif` | Admin (= Superadmin, un seul compte) et Employés |
| `postes` | `id`, `libelle`, `actif` | Développeur, Secrétaire, … (liste déroulante) |
| `badges` | `id`, `utilisateur_id`, `jeton_hash`, `payload_qr`, `actif`, `cree_le` | QR avec jeton aléatoire ; on stocke le **hash**, pas le jeton en clair |
| `biometries` | `id`, `utilisateur_id`, `type`, `modele_chiffre`, `iv`, `lecteur_id`, `cree_le` | 3–5 descripteurs visage ou templates empreinte, chiffrés AES-GCM |
| `pointages` | `id`, `utilisateur_id`, `type`, `detected_at`, `methode`, `date_max_vue`, `statut_sync`, `sheet_ligne_id`, `cree_le` | Arrivée / Pause / Reprise / Départ |
| `sync_queue` | `pointage_id`, `tentatives`, `dernier_erreur`, `synced_at` | file d'attente vers Google Sheets |
| `journal` | `id`, `action`, `cible`, `detail`, `date` | audit local (traçabilité des pointages et refus) |

### 2.2 Base serveur (SQLite — `node:sqlite`)

| Table | Colonnes clés | Rôle |
|---|---|---|
| `clients` | `code`, `statut` (`actif`/`suspendu`/`expire`), `expire_le`, `cree_le`, `maj_le` | registre des codes clients |
| `evenements` | `id`, `code_client`, `type`, `detected_at`, `sheet_statut`, `sync_le` | miroir des pointages reçus |
| `journal` | `id`, `action`, `cible`, `detail`, `date` | audit plateforme |

La **clé privée Ed25519** est un fichier served-only (`keys/licence-private.pem`). La **clé publique** est épinglée dans le code de la PWA (constante compilée).

### 2.3 Charge utile de licence (signée)

```json
{
  "v": 1,
  "code": "CLI-2026-0001",
  "statut": "actif",
  "expire_le": "2027-05-26T00:00:00.000Z",
  "server_time": "2026-11-26T10:12:00.000Z",
  "nonce": "a1b2c3…"
}
```

Signée en **Ed25519**, encodée `base64url` pour le transport. Vérifiable **hors ligne** avec la clé publique épinglée et le dernier cache valide.

---

## 3. Règles de sécurité et contrôles

1. **Licence** : signature Ed25519 vérifiée à chaque validation ; code inconnu/suspendu/expiré → **blocage total** (aucun paramètre accessible).
2. **Anti-recul d'horloge** : on conserve `date_max_vue = max(date_max_vue, server_time, detected_at)`. Si l'horloge locale repasse en dessous, on refuse le pointage et on journalise.
3. **Heure serveur** : enregistrée à chaque synchronisation réussie ; sert de référence pour détecter un recul d'horloge et pour la date des pointages.
4. **Compteur de non-synchronisés** : surveillé ; au-delà d'un seuil (proposition : 50), on exige une synchronisation avant de nouveaux pointages.
5. **14 jours** : `derniere_connexion_sheets` mise à jour à chaque écriture Sheets réussie ; dépassement → écran de blocage définitif jusqu'à réactivation côté plateforme.
6. **Mots de passe** : PBKDF2-SHA256 via WebCrypto, 310 000 itérations, sel aléatoire 16 octets, jamais stocké en clair.
7. **Biométrie** : AES-GCM (clé `CryptoKey` non extractible conservée en IndexedDB), IV aléatoire par enregistrement, **aucune photo stockée**, aucun modèle envoyé à la plateforme.
8. **Agent empreinte** : écoute sur `127.0.0.1`, vérifie l'`Origin` de la PWA + jeton à chaque appel, et ne renvoie que le résultat 1:1 du SDK — jamais le template brut hors du poste.
9. **Google Sheets** : valeurs préfixées d'une apostrophe si elles commencent par `=`, `+`, `-`, `@` (anti-injection de formules), déduplication par ID en colonne.

---

## 4. LES 5 ÉTAPES

> Chaque étape se termine par un **critère de validation observable**. On ne passe à la suivante que lorsque le critère est vert.

### Étape 1 — Socle PWA, SQLite locale et licence signée

**Objectif** : transformer le template TailAdmin en coquille PWA installable, avec une vraie base SQLite et un module de licence vérifiable hors ligne. Aucun écran métier pour l'instant.

**À faire**
1. Renommer le paquet `rhconnect-lite`, nettoyer `src/App.tsx` (retirer les pages démo Charts/Calendar/UiElements), garder le layout admin.
2. Ajouter `vite-plugin-pwa` : `manifest.webmanifest`, icônes 192/512/maskable, `sw.js` avec précache des fichiers WASM/Worker, stratégie réseau-d'abord pour l'HTML et cache-d'abord pour le statique.
3. Ajouter `@sqlite.org/sqlite-wasm` et copier `index.mjs` + `sqlite3.wasm` dans `public/vendor/sqlite/`. Créer `src/workers/sqlite-worker.js` (OPFS SAHPool, `/presence-local.db`, schema ci-dessus, actions `init/query/run/exec/exportFile/importFile`).
4. Créer `src/lib/db.ts` (wrapper Promise du Worker, conservant une API simple) et `src/lib/licence.ts` :
   - `verifierCode(code)` → appel `GET /api/licence?code=...` ;
   - `verifierSignature(charge, signature, clePublique)` via `crypto.subtle.verify('Ed25519', …)` ;
   - `estBloque()` : code inconnu, suspension, expiration, et `date_max_vue` cohérente.
5. Créer le backend minimal dans `RHConnect Lite/server/` : `server.js` (Express), `node:sqlite`, table `clients`, endpoint de validation signé, génération de la paire de clés au premier lancement. `vite.config.ts` : proxy `/api` → backend en dev.
6. Ajouter l'écran de blocage total (aucun paramètre accessible) et la page « licence invalide ».

**Fichiers** : `package.json`, `vite.config.ts`, `index.html`, `src/App.tsx`, `src/lib/{db,licence}.ts`, `src/workers/sqlite-worker.js`, `public/vendor/sqlite/`, `server/{server.js,licence.js}`.

**✅ Critère de validation** : la PWA s'installe en HTTPS, le Worker affiche `SQLite WASM · OPFS SAHPool`, un code inconnu affiche l'écran de blocage, un code valide passe, et la licence reste vérifiable après coupure réseau.

---

### Étape 2 — Assistant de configuration initiale en 3 étapes (transactionnel)

**Objectif** : installer un poste chez un client en une seule opération tout-ou-rien.

**À faire**
1. Route `/configurer` avec un `Stepper` (3 écrans) :
   - **Étape 1** : code client → validation en ligne + vérification de signature → licence mise en **mémoire** uniquement.
   - **Étape 2** : lien/ID du Google Sheet, nom de l'onglet, type d'appareil (`mobile` | `pc` | `pc-empreinte`) → test d'écriture puis suppression d'une ligne d'essai via le proxy Sheets.
   - **Étape 3** : création de l'**Admin** (alias Superadmin, email + mot de passe haché PBKDF2) + confirmation.
2. **Transaction applicative** : aucune écriture en base avant la dernière étape. Le commit final se fait en **une seule transaction SQLite** (`licence` + `configuration` + `utilisateurs` + `meta`). Si une étape échoue (code invalide, Sheet inaccessible, mot de passe invalide, annulation) → `ROLLBACK`, nettoyage du staging, message clair, **rien n'est persisté**. Le registre distant est en **lecture seule** pendant le wizard : aucun code client n'est créé ni modifié par la PWA.
3. Afficher dans l'assistant l'adresse du compte de service à partager en **Éditeur** (fournie par `/api/config/public`, sans secret).
4. Empêcher toute modification de la config tant que le wizard n'est pas commité (boutons de pointage masqués).

**Fichiers** : `src/pages/Configuration/Wizard.tsx`, `src/components/config/StepCode.tsx`, `StepSheet.tsx`, `StepSuperAdmin.tsx`, `src/lib/config.ts`, `server/sheets.js`.

**✅ Critère de validation** : sur 3 scénarios (code refusé / Sheet inaccessible / mot de passe invalide), la base locale reste **vide** ; au 4ᵉ scénario (tout valide), la config + le compte Admin existent et les boutons apparaissent.

---

### Étape 3 — Administration : rôles, postes, employés et badges QR

**Statut** : implémentée et validée le 26 novembre 2026 (voir `docs/03-ETAPE-3.md`).

**Objectif** : donner à l'Admin (Unique, alias Superadmin) les outils pour créer la structure, sans toucher à la licence ni à la config Sheets.

**À faire**
1. `src/pages/AuthPages/SignIn.tsx` adapté : login local (email + mot de passe vérifié en PBKDF2), session en mémoire + `sessionStorage`, verrouillage après N échecs.
2. Garde de routes React Router : `/admin` et `/employes` (Admin uniquement), `/pointage` (Admin et Employé). Il n'existe qu'un seul compte Admin.
3. Crud **postes** (`postes`) : libellé, activation, utilisé comme `<select>` à la création d'employé.
4. Crud **employés** : nom, prénom, matricule (unique), poste, génération automatique d'un **jeton aléatoire 32 octets** → QR encodé `RHCL:<jeton>` (`qrcode`) ; on ne stocke que `sha256(jeton)`. `statut_biometrie = 'non_enrole'`.
5. L'Admin crée les **postes** et les **employés** (nom, prénom, e-mail, poste ; le matricule reste facultatif dans le schéma) ; aucun mot de passe employé n'est demandé et aucun autre rôle n'est créable depuis la PWA.
6. Écrans de lecture : `/employes/liste` (liste dédiée des employés, séparée du formulaire `/employes`), liste pointages, filtres par date/poste.

**Fichiers** : `src/pages/Admin/*`, `src/components/employes/*`, `src/lib/{auth,employes,postes}.ts`, `src/components/common/RequireRole.tsx`.

**✅ Critère de validation** : l'Admin crée un poste puis un employé avec son e-mail et son poste, sans mot de passe ; le QR du nouvel employé est scannable et son statut est `non_enrole` ; seul l'Admin se connecte et voit l'administration.

---

### Étape 4 — Pointage et biométrie locale (4 boutons + ⚙️)

**Statut** : implémentée et validée ; détail dans `docs/04-ETAPE-4.md`.

**Objectif** : produire des pointages vérifiés, exclusivement avec des données biométriques restées sur le poste.

**À faire**
1. `FloatingActions.tsx` : 4 boutons (🟢 Arrivée, ⏸️ Pause, ▶️ Reprise, 🏁 Départ) + ⚙️.
2. Le ⚙️ ouvre d'abord un **gate** email + mot de passe (vérifié en local pour l'Admin) avant d'afficher la configuration. C'est le seul moyen d'accéder aux paramètres.
3. **Flux de pointage** : scan du badge QR → vérification du hash du jeton → lecture des modalités réellement enregistrées. L'enrôlement se fait **uniquement côté Admin**, dans la liste des employés. Si aucune biométrie n'existe, le pointage est refusé et l'Admin doit enrôler l'employé ; le badge seul n'est accepté que si le visage **et** l'empreinte sont enregistrés.
4. **Popup de choix** : Empreinte ou Visage.
5. **Visage** (`face-api.js` + modèles locaux) : guidage en 3 poses (face caméra, tourner à gauche, tourner à droite), détection d'angle de tête via les landmarks = **détection de vivacité**. Conserver 3–5 descripteurs 128-D, chiffrés AES-GCM. **Aucune photo conservée.**
6. **Empreinte (PC avec lecteur)** : `RHConnectAgent/` (service Windows autodémarré) utilisant le SDK fabricant ; API `http://127.0.0.1:<port>` avec contrôle strict de l'`Origin` + jeton. Enrôlement = 3 poses du même doigt → template chiffré en SQLite avec `lecteur_id`. Pointage = comparaison 1:1. Changement de lecteur → ré-enrôlement obligatoire.
7. **Mobile** : visage uniquement (aucun capteur biométrique de l'appareil, aucune empreinte transmise).
8. Chaque pointage validé est écrit dans `pointages` + `sync_queue` avec `date_max_vue` et `heure_serveur_sync`.

**Fichiers** : `src/components/pointage/*`, `src/lib/{biometrie,visage,empreinte,badge}.ts`, `RHConnectAgent/` (agent Windows), `public/models/face-api/`.

**✅ Critère de validation** : un employé sans biométrie ne peut pas pointer ; après enrôlement par l'Admin, les 4 boutons créent des lignes en SQLite ; les descripteurs/templates sont chiffrés et aucun fichier photo n'existe dans l'OPFS ; le badge seul est refusé tant que le visage et l'empreinte ne sont pas tous deux enregistrés ; le refus d'un visage inconnu est journalisé.

---

### Étape 5 — Synchronisation Sheets, anti-triche, export Excel et déploiement

**Statut** : implémentée et validée ; détail dans `docs/05-ETAPE-5.md`.

**Objectif** : rendre le système opérationnel chez le client et le verrouiller dans le temps.

**Livré**
1. `src/lib/sync.ts` : file locale → `POST /api/pointages` (proxy serveur) → Google Sheets du client. Colonnes **A:H** figées : `Horodatage | Poste | Type | Méthode | Identité | Statut | ID | Synchronisé le`. Le statut de la colonne F est **métier** (`present` / `en_pause` / `absent`), jamais `statut_sync` (visible en H). Déduplication par ID, anti-injection de formules, retry/backoff (2 s → 1 h), ping si la file est vide, `derniere_connexion_sheets` rafraîchi seulement après confirmation serveur.
2. Révalidation de la licence au lancement + toutes les heures. Le contrôle des **14 jours** est fait **avant** toute synchronisation (sinon un ping masquerait le blocage) ; écran total, y compris le ⚙️, jusqu'à réactivation signée côté plateforme.
3. Anti-triche complet : signature Ed25519 épinglée, `date_max_vue`, `heure_serveur_sync`, compteur de non-synchronisés (50 max), refus si horloge locale en retard de plus de 5 min.
4. Export **Excel** ExcelJS (`.xlsx`) avec repli local hors ligne + `GET /api/client/export` pour les lignes déjà synchronisées.
5. Sauvegarde/restauration de `presence-local.db` et journal d'audit consultable dans le ⚙️.
6. Déploiement HTTPS, en-têtes COOP/COEP, **aucune réponse 304** sur le worker SQLite/WASM (`vite.config.ts` en dev/preview, Worker Cloudflare en production) — voir `docs/09-CLOUDFLARE.md`.

**Fichiers** : `src/lib/{sync,export,licence,pointages}.ts`, `server/{server.js,store.js,sheets.js,licence.js}`, `vite.config.ts`, `public/sw.js`, `worker/`, `docs/{09-CLOUDFLARE.md,05-ETAPE-5.md,INSTALLATION.md,RUNBOOK.md,GUIDE-SHEETS.md}`.

**✅ Critère de validation** : vérifié en mode `RHCL_SHEETS_TEST=1` (pas de classeur Google réel disponible ici) — file → A:H, déduplication, injection neutralisée, statut métier accepté/refusé, blocage 14 jours puis réactivation signée, export `.xlsx` conforme, sauvegarde/restauration, `crossOriginIsolated = true` et worker en `200`.

---

## 5. Ordre d'exécution et dépendances

| Étape | Dépend de | Livrable tangible | Risque principal |
|---|---|---|---|
| 1 | — | PWA installable + SQLite + licence signée | OPFS : un seul onglet par origine |
| 2 | 1 | Wizard 3 étapes, commit tout-ou-rien | Test Sheet avant commit |
| 3 | 2 | Postes, employés, QR, rôles | Unicité du matricule, hachage du jeton |
| 4 | 3 | Pointage + biométrie locale + agent PC | SDK lecteur variable, guidage visage |
| 5 | 1 + 4 | Sync Sheets, 14 jours, Excel, déploiement | Quotas API Google, horloge client |

---

## 6. Définition de terminée (globale)

- [x] `npm run build` et `npm run lint` sans erreur dans `RHConnect Lite/` (2 avertissements `react-refresh` hérités du template).
- [ ] PWA installable en HTTPS, service worker `rhconnect-lite-v5`, 0 erreur console au lancement (HTTPS client à valider).
- [x] Aucune clé de compte de service ni aucun modèle biométrique présent dans le bundle navigateur (modèles face-api servis depuis `public/`).
- [x] Code inconnu / suspendu / expiré → blocage total vérifié.
- [x] 14 jours sans Sheets → blocage total vérifié, réactivation signée vérifiée.
- [x] Employé sans biométrie → pointage refusé ; après enrôlement par l'Admin → pointage accepté ; badge seul seulement si visage et empreinte sont enregistrés.
- [x] Visage : 3–5 descripteurs chiffrés, zéro photo, vivacité par angle de tête (caméra réelle à valider chez le client).
- [x] Empreinte : 3 poses, template chiffré lié au `lecteur_id`, comparaison 1:1 (SDK fabricant à brancher chez le client).
- [x] Export `.xlsx` conforme aux colonnes A:H du Sheet, sans `statut_sync` dans la colonne F.
- [x] Worker SQLite et WASM servis sans `304` (plugin `sansRevalidation()` + Worker Cloudflare).
- [x] Données de test supprimées avant livraison (codes `RHCL-TEST-*`, pointages/journaux serveur, jeton agent, onglets et processus).
- [ ] Intégration Google réelle validée avec le classeur du client (mode test local utilisé ici).

---

## 7. Limites à accepter et à documenter pour le client

1. **HTTPS obligatoire** : PWA, OPFS et caméra ne fonctionnent pas en HTTP (sauf `localhost`).
2. **Origine figée** : changer de domaine rend la base OPFS précédente inaccessible → export/import `.db` obligatoire.
3. **Un seul onglet** de la PWA par poste (contrainte OPFS SAHPool).
4. **Licence en ligne** : le registre doit rester joignable ; hors ligne, on utilise le dernier cache signé, mais pas au-delà de 14 jours.
5. **Lecteur d'empreinte** : chaque marque a son SDK et ses templates ; prévoir un installateur par modèle et un ré-enrôlement lors d'un changement de lecteur.
6. **Biométrie = confort, pas contrôle d'accès critique** : le QR du badge reste le facteur déclenchant ; la biométrie vérifie l'identité sur le poste. L'enrôlement est fait par l'Admin depuis la liste des employés, sans code d'activation.
