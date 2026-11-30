> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).

# Étape 2 — Assistant de configuration initiale (3 étapes, transactionnel)

**Statut** : implémentée et validée le 26 novembre 2026.
**Périmètre** : uniquement `RHConnect Lite/`.

---

## 1. Parcours utilisateur

Route `/configurer`. Un poste non installé est automatiquement redirigé vers cette route
depuis `/` (`src/pages/Accueil.tsx`). Dès que l'installation est commitée, la route affiche
« Poste déjà configuré » : il n'existe aucun deuxième wizard.

1. **Code client** — validation en ligne via `GET /api/licence`, vérification de la signature
   Ed25519 avec la clé épinglée. **Aucune écriture locale** (`verifierCode(code, { persister: false })`).
2. **Google Sheet** — lien ou ID du classeur, nom de l'onglet, type d'appareil
   (`mobile` / `pc` / `pc-empreinte`). L'API affiche l'adresse du compte de service à partager
   en **Éditeur**. `POST /api/sheets/test` écrit une ligne d'essai en A:H puis la supprime.
3. **Compte Admin** — nom, prénom, e-mail, mot de passe (12 caractères minimum, majuscule,
   minuscule et chiffre), confirmation. Hachage **PBKDF2-SHA256 / 310 000 itérations** avec sel
   aléatoire 16 octets (`src/lib/auth.ts`).

Le dernier bouton re-valide le code **en lecture seule** avant le commit, puis exécute **une
seule transaction SQLite** (`src/lib/config.ts` → `etapesInstallation()`) :

- `licence` (avec `derniere_connexion_sheets = maintenant`) ;
- `configuration` (une ligne, `id = 1`) ;
- `utilisateurs` (le seul compte `role = 'admin'`) ;
- `meta` : `etat_installation`, `derniere_connexion_sheets`, `derniere_verification_licence` ;
- `journal` : `installation_complete`.

Si une étape échoue, le SAVEPOINT du worker annule tout : **rien n'est persisté**. Le registre
distant reste en lecture seule pendant toute l'installation.

---

## 2. Fichiers ajoutés ou modifiés

| Fichier | Rôle |
|---|---|
| `src/pages/Configuration/Wizard.tsx` | Stepper 3 étapes + écran de succès |
| `src/lib/config.ts` | Parsing de l'ID Sheets, test du classeur, transaction d'installation |
| `src/lib/auth.ts` | Hachage et règles du mot de passe Admin |
| `src/lib/licence.ts` | Ajout de `etapeLicence()` / `etapeMeta()`, aucune écriture en mode `persister: false` |
| `src/pages/Accueil.tsx` | Redirection vers le wizard si le poste n'est pas installé |
| `src/App.tsx` | Routes `/`, `/configurer`, `/diagnostic` |
| `server/sheets.js` | Proxy Google Sheets (compte de service) + `sansFormule()` + mode test |
| `server/server.js` | `POST /api/sheets/test` (code actif obligatoire), `/api/config/public` enrichi |

---

## 3. Configuration Google Sheets réelle

1. Activer l'API **Google Sheets** dans le projet Google Cloud.
2. Créer un compte de service, générer une clé **JSON**, la télécharger une seule fois.
3. Déposer le JSON dans `server/data/google-service-account.json` (dossier exclu de Git),
   ou définir `GOOGLE_SERVICE_ACCOUNT_KEY` avec son chemin absolu.
4. Partager le classeur du client avec l'adresse e-mail du compte de service, rôle **Éditeur**.
5. L'onglet indiqué dans le wizard doit exister exactement (nom sensible à la casse).

Le serveur ne renvoie au navigateur que l'**adresse e-mail** du compte de service, jamais la clé.
Les valeurs commençant par `=`, `+`, `-` ou `@` sont préfixées d'une apostrophe avant écriture
(protection contre l'injection de formules).

### Mode test local (développement uniquement)

`RHCL_SHEETS_TEST=1 npm run api` court-circuite l'appel Google : le test est journalisé côté
serveur sans écrire dans un classeur. Ce mode **ne doit jamais être activé en production** ; le
serveur affiche un avertissement au démarrage et `/api/config/public` le signale (`mode_test`).

---

## 4. Validation effectuée dans le navigateur

| Scénario | Résultat | Persistance |
|---|---|---|
| Code inconnu | « Ce code client n'existe pas. » | Aucune |
| ID de classeur invalide | « Lien ou identifiant du Google Sheet invalide. » | Aucune |
| Mot de passe trop court | « Le mot de passe doit contenir au moins 12 caractères. » | Aucune |
| Code + Sheet + Admin valides | « Installation terminée » | Licence + configuration + Admin + meta en une transaction |
| Rechargement après succès | « Poste déjà configuré » | Installation définitive |
| Simulation 15 jours sans Sheets | « Application bloquée · sheets_obsolete » | Contrôle des 14 jours actif dès l'installation |

Après validation, les données de test ont été supprimées : base locale vidée via le worker,
code `RHCL-TEST-002` supprimé du registre serveur.

`npm run build` et `npm run lint` : OK (0 erreur ; 2 avertissements `react-refresh` hérités du template).

---

## 5. Limites restantes

- Le backend Google Sheets n'a pas encore été testé avec un **vrai classeur client** (aucun
  classeur fourni dans cet environnement). Le code est prêt ; il faut répéter le scénario 4 avec
  la clé de compte de service réelle.
- L'écran d'accueil après installation reste le diagnostic de l'étape 1 ; les écrans Admin et
  pointage arrivent aux étapes 3 et 4.
- Aucune sauvegarde/restauration de la base locale n'est proposée dans le wizard (prévue étape 5).
