# Agent local d'empreinte — RHConnect Lite

Service Windows loopback qui pilote le lecteur d'empreinte et renvoie **uniquement des templates opaques** à la PWA. Il n'écrit aucun template ni image sur le disque.

## 1. Sécurité

- Écoute `127.0.0.1` uniquement (jamais `0.0.0.0`).
- Toute requête `POST` exige :
  - un `Origin` explicitement autorisé (`RHCL_ORIGINS`) ;
  - l'en-tête `X-RHCL-Token` avec le jeton généré au premier lancement.
- Le jeton est créé dans `agent-token.txt` (ne pas le versionner ni le transmettre par e-mail).
- Aucun CORS générique : une origine inconnue reçoit `403`.

## 2. Démarrage

```powershell
cd RHConnectAgent
npm start
```

Au premier lancement, le jeton s'affiche dans la console. Le saisir dans **RHConnect Lite → Paramètres → Agent d'empreinte** avec l'URL `http://127.0.0.1:37841`.

Origines autorisées (séparées par des virgules) :

```powershell
$env:RHCL_ORIGINS = "https://pointage.mon-domaine.fr,http://localhost:5173"
```

## 3. SDK fabricant

Le SDK n'est pas fourni. Définir le chemin d'un module local :

```powershell
$env:RHCL_FINGERPRINT_SDK = "C:\RHConnect\sdk-mon-fabricant.js"
```

Le module doit exporter `creerLecteur()` retournant :

| Membre | Type | Rôle |
|---|---|---|
| `id` | `string` | Identifiant stable du lecteur ; un changement force le ré-enrôlement |
| `capturer()` | `Promise<string>` | Un template opaque, jamais de pixels |
| `comparer(a, b)` | `Promise<number>` | Similarité entre 0 et 1 |

Seuil retenu : `0.82`.

## 4. Simulation (développement uniquement)

```powershell
$env:RHCL_ALLOW_SIMULATION = "1"
npm start
```

⚠️ **Ne jamais activer la simulation chez un client** : elle n'authentifie aucune empreinte réelle.

## 5. Service Windows

Pour un démarrage automatique, utiliser `nssm` ou `node-windows` avec :

```text
Executable : C:\Program Files\nodejs\node.exe
Arguments  : C:\RHConnect\RHConnectAgent\server.js
Working dir: C:\RHConnect\RHConnectAgent
```

Le compte de service doit lire `agent-token.txt` et accéder au périphérique USB. Redémarrer le service après changement d'origine ou de SDK.

## 6. API

| Route | Méthode | Auth | Description |
|---|---|---|---|
| `/health` | GET | non | `lecteur_id`, `mode` |
| `/enroll` | POST | origine + jeton | 3 à 5 captures, renvoie les templates |
| `/verify` | POST | origine + jeton | capture + comparaison 1:1, renvoie `score` |

Les templates renvoyés sont chiffrés côté navigateur (AES-GCM) puis stockés dans la base SQLite locale.
