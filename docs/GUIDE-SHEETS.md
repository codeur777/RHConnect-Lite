> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).

# RHConnect Lite — Guide Google Sheets

**Public** : intégrateur + administrateur client. **Périmètre** : `RHConnect Lite/` uniquement.

---

## 1. Principe

Le navigateur **ne parle jamais directement à Google** et ne choisit pas le classeur cible :

```text
PWA → /api/pointages (notre serveur) → API Google Sheets (compte de service)
```

Les clés JSON des comptes de service restent dans `server/data/comptes-service/` (l'ancienne clé `server/data/google-service-account.json` ou `GOOGLE_SERVICE_ACCOUNT_KEY` reste acceptée). Chaque poste possède un jeton d'installation automatique, envoyé dans l'en-tête `X-RHConnect-Installation`. Le classeur et l'onglet sont enregistrés côté serveur lors de `POST /api/sheets/test` (table `installations`) et rattachés à ce jeton : la PWA ne peut pas modifier la cible d'un autre client. Chaque classeur utilise en plus **son propre compte de service**, attribué une fois pour toutes dans la table `affectations_comptes` : la fuite d'une clé n'expose qu'un seul client.

---

## 2. Préparation côté Google

1. Créer un projet Google Cloud et acter l'API **Google Sheets API**.
2. Créer **un compte de service par client** manuellement dans la Console
   Google Cloud. Le quota par défaut est de 100 comptes par projet.
3. Copier les clés JSON dans `server/data/comptes-service/` sur le serveur
   (hors `dist/`, hors dépôt, permissions 0600, propriétaire `www-data`).
4. Créer le classeur du client avec un onglet, par exemple `Pointages`.
5. Dans `/configurer`, saisir le lien du classeur : le Wizard affiche
   automatiquement l'e-mail du compte attribué à CE classeur.
6. **Partager le classeur en Éditeur** avec cet e-mail
   (`...@....iam.gserviceaccount.com`). Sans cela : HTTP 403 `sheet_inaccessible`.
7. Récupérer l'ID dans l'URL :

   ```text
   https://docs.google.com/spreadsheets/d/1AbCdEf.../edit#gid=0
                                            └────────┘
   ```

Le wizard RHConnect Lite demande : ID du classeur, nom de l'onglet, type d'appareil (`mobile`, `pc`, `pc-empreinte`). Aucun code client n'est demandé. Le serveur teste l'accès en écriture (ligne d'essai supprimée immédiatement) avant de mémoriser la configuration **de ce poste**. Pour partager un même classeur entre plusieurs postes d'un client, saisir le même lien et le même onglet sur chaque poste : plusieurs jetons peuvent viser le même Sheet et reçoivent le même compte de service.

Les clés JSON sont chiffrées puis importées dans D1 selon
[09-CLOUDFLARE.md](./09-CLOUDFLARE.md), § 3.2. **Ne jamais retirer une clé déjà
attribuée** : le client perdrait l'accès à son classeur.

---

## 3. Colonnes figées A:H

| Colonne | En-tête | Contenu |
|---|---|---|
| A | `Horodatage` | ISO 8601 UTC du pointage |
| B | `Poste` | libellé du poste de l'employé |
| C | `Type` | `arrivee`, `pause`, `reprise`, `depart` |
| D | `Méthode` | `visage`, `empreinte`, `badge` |
| E | `Identité` | `matricule — prénom nom — poste` |
| F | `Statut` | **`present`**, **`en_pause`**, **`absent`** (statut métier) |
| G | `ID` | UUID du pointage, clé de déduplication |
| H | `Synchronisé le` | horodatage de l'écriture réussie |

> Le statut de file local (`en_attente`, `sync`, `erreur`) ne va **jamais** dans la colonne F. Son état se lit dans la colonne H et dans l'export `.xlsx`.

Toute valeur commençant par `=`, `+`, `-` ou `@` est préfixée d'une apostrophe (`'`), côté serveur et côté export, pour empêcher l'injection de formules. Exemple : `'=SUM(1+1)`.

### Onglet « Synthèse » (lecture quotidienne)

En plus du journal A:H, le serveur crée et alimente un second onglet nommé **`Synthèse`** (une ligne par employé et par jour). Il n'est pas nécessaire de le créer à la main. La ligne d'en-tête de `Sheet1` est mise en vert lisible et celle de `Synthèse` en bleu, en gras dans les deux cas.

| Colonne | En-tête | Contenu |
|---|---|---|
| A | `Date` | date locale `AAAA-MM-JJ` du pointage |
| B | `Employé` | prénom et nom |
| C | `Département` | libellé du poste |
| D | `Arrivée` | première arrivée locale |
| E | `Début Pause` | heure locale de la pause |
| F | `Fin Pause` | heure locale de la reprise |
| G | `Départ` | dernier départ local |
| H | `Statut` | `À l'heure` ou `EN RETARD` |
| I | `Retard Arrivée (min)` | arrivée après `07:30` |
| J | `Retard Pause (min)` | début de pause après `12:00` |
| K | `Pause Courte (min)` | pause de moins de 120 minutes |
| L | `Départ Anticipé (min)` | départ avant `17:30` |
| M | `Total Retard (min)` | I + J + K + L |
| N | `Heures travaillées` | temps travaillé hors pause, au format `HH:MM` |
| O | `Matricule` | matricule automatique (conservé) |
| P | `Méthodes` | `Arrivée : empreinte; Départ : visage` … (conservé) |

Les colonnes H, I, J, K, L et M d'une ligne en retard reçoivent un **fond rouge** et un texte rouge gras. Les lignes existantes sont mises à jour (pas de doublon) ; clé de correspondance : `Date + Matricule`. Un ancien onglet à 11 colonnes est migré automatiquement à la première écriture.

### Pointages badge « à valider » (fond orange)

Un pointage effectué avec le badge seul (`méthode = badge`) est **toujours** accompagné d'une photo de passage capturée sur le poste. La ligne A:H est écrite immédiatement avec un **fond orange**, mais elle n'alimente pas l'onglet `Synthèse` tant que l'Administrateur n'a pas tranché :

- `valider` (`POST /api/pointages/valider` avec `action: "valider"`) : la ligne reprend sa couleur normale, le pointage est ajouté à `Synthèse`, et la capture photo locale est supprimée ;
- `rejeter` (`action: "rejeter"`) : la ligne est supprimée du classeur et le pointage local est effacé (capture incluse), avec une trace dans le journal.

La ligne est retrouvée par son **ID en colonne G**, jamais par un numéro de ligne mémorisé : un tri ou une suppression ne peut donc pas toucher le pointage d'un autre employé. La validation n'est possible qu'après une synchronisation réelle (`statut_sync = sync`) ; sinon la route répond `409 pointage_non_synchronise`. Elle exige aussi la **photo de référence de l'employé** : tant qu'elle manque (employé créé avant cette version), l'Admin doit l'ajouter depuis la liste des employés avant de pouvoir valider. Les photos ne quittent jamais le poste : seule la ligne de pointage est écrite dans Google Sheets.

---

## 4. Endpoints utiles

Sauf `/api/sante` et `/api/config/public`, toutes les routes exigent l'en-tête
`X-RHConnect-Installation` (jeton automatique du poste). Sans jeton valide :
`400` ; jeton inconnu : `403 installation_non_configuree`.

| Route | Description |
|---|---|
| `GET /api/config/public` | e-mail du compte de service (ajouter `?spreadsheet_id=…` pour obtenir celui du classeur), colonnes, `mode_test` |
| `POST /api/sheets/test` | test d'écriture + enregistrement du classeur de cette installation |
| `GET /api/sheets/connexion` | ping sans écriture de ligne |
| `POST /api/pointages` | écriture par lot (max 100), déduplication par ID |
| `POST /api/pointages/valider` | décision Admin d'un pointage badge : `valider` ou `rejeter` |
| `GET /api/client/export` | lignes A:H de cette installation seulement |

Exemple de lot (avec l'en-tête `X-RHConnect-Installation` du poste) :

```json
{
  "pointages": [
    {
      "id": "4598af46-f96d-45e3-bc49-e7a1c48e67c8",
      "horodatage": "2026-11-26T22:58:28.202Z",
      "type": "arrivee",
      "methode": "visage",
      "identite": "RHCL-2026-4F3A9C21D8E0 — Claire Martin — Production",
      "statut": "present",
      "statut_validation": "aucun",
      "date_max_vue": "2026-11-26T22:58:11.370Z"
    }
  ]
}
```

Réponse (extrait) :

```json
{
  "ok": true,
  "synchronises": [{ "id": "4598…", "sheet_ligne_id": 12 }],
  "deja_synchronises": [],
  "en_attente": [],
  "heure_serveur": "2026-11-26T22:58:28.437Z",
  "colonnes": ["Horodatage", "Poste", "Type", "Méthode", "Identité", "Statut", "ID", "Synchronisé le"],
  "mode": "google"
}
```

`mode` vaut `google` en production, `test-local` uniquement si `RHCL_SHEETS_TEST=1`. Dans ce dernier cas, `POST /api/pointages` répond **503 `mode_test_local`** : aucun ID n'est enregistré comme déjà synchronisé, aucun pointage n'est marqué « synchronisé » côté poste, et le compteur anti-triche n'est pas rafraîchi.

Exemple de décision Admin sur un pointage badge déjà synchronisé :

```json
{
  "action": "valider",
  "pointage": {
    "id": "4598af46-f96d-45e3-bc49-e7a1c48e67c8",
    "horodatage": "2026-11-26T22:58:28.202Z",
    "type": "arrivee",
    "methode": "badge",
    "identite": "RHCL-2026-4F3A9C21D8E0 — Claire Martin — Production",
    "statut": "present",
    "date_local": "2026-11-26",
    "heure_locale": "22:58",
    "matricule": "RHCL-2026-4F3A9C21D8E0",
    "employe": "Claire Martin",
    "poste": "Production",
    "retard_minutes": 0
  }
}
```

La réponse contient `mode`, `ligne` (numéro retrouvé par l'ID en colonne G) et le résultat de l'écriture `Synthèse`. En cas de rejet, la ligne Sheet et le pointage serveur sont supprimés.

---

## 5. Déduplication et reprise

- Le serveur conserve chaque ID reçu dans `pointages_recus`. Un ID déjà écrit est renvoyé dans `deja_synchronises` et **n'est pas réécrit**.
- Si le navigateur envoie deux fois le même lot, la source de vérité reste le serveur ; la file locale est vidée pour les IDs confirmés ou déjà connus.
- En cas de coupure réseau : les pointages restent dans `sync_queue`, avec `tentatives` et `prochaine_tentative`. Backoff : 2, 4, 8, 16 … 3600 secondes (plafond 1 h).
- Si le classeur est supprimé ou le partage révoqué : `sheets_sync_echec` est journalisé, la file locale conservée, et le compteur 14 jours continue de descendre jusqu'au blocage total.

---

## 6. Quotas et bonnes pratiques

- Lot recommandé : 50 pointages (maximum serveur 100). Un poste isolé n'écrit donc qu'une requête Sheets par lot.
- Ne jamais partager le classeur avec les utilisateurs de la PWA : eux n'accèdent qu'au proxy.
- Ne pas modifier les en-têtes A:H ni trier le classeur : les lignes sont ajoutées en fin d'onglet et l'ID en G sert de clé.
- Surveiller `journal` côté serveur : `sheets_sync_echec`, `sheets_test_echec`, `export_serveur`.
- Le mode `RHCL_SHEETS_TEST=1` est **interdit en production** : il n'ajoute aucune ligne réelle au classeur et refuse désormais explicitement les lots de pointages au lieu d'afficher « synchronisé ».

---

## 7. Dépannage rapide

| Symptôme | Cause probable | Action |
|---|---|---|
| « synchronisé » mais aucune ligne dans le classeur | `RHCL_SHEETS_TEST=1` sur l'API (visible dans `GET /api/config/public` → `mode_test: true`) | déposer la clé JSON du compte de service, partager le classeur en Éditeur, redémarrer l'API sans cette variable |
| Onglet introuvable | le champ « Nom de l'onglet » contient le nom du fichier (`PresenceRH`) au lieu de celui de la feuille (`Sheet1`) | saisir le nom de l'onglet, pas le nom du fichier |
| `sheet_inaccessible` | classeur non partagé avec le compte de service, ID erroné, API désactivée | partager en écriture, vérifier l'ID et l'API |
| `classeur_non_configure` | wizard non finalisé ou configuration perdue côté serveur | refaire `POST /api/sheets/test` |
| `sheets_obsolete` | > 14 jours sans écriture/ping | voir `docs/RUNBOOK.md` § réactivation |
| `pointage_invalide` | statut hors `present`/`en_pause`/`absent` ou horloge trop en avance | vérifier la version du client et l'heure du poste |
| Formule visible dans la cellule | valeur légitime commençant par `=`/`+`/`-`/`@` | préfixe `'` attendu : ce n'est pas une erreur |
