> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).

# Étape 1 — Socle PWA, SQLite locale et licence signée

**Statut** : implémentée et validée le 26 novembre 2026.
**Périmètre** : uniquement `RHConnect Lite/`.

---

## 1. Ce qui a été mis en place

### PWA

- `index.html` en français, titre, `theme-color`, lien vers `/manifest.webmanifest`, icônes 192/512/maskable.
- `public/manifest.webmanifest` : `display: standalone`, `start_url: /`, icônes PNG.
- `public/sw.js` :
  - navigation en **réseau d'abord** avec repli sur le shell hors ligne ;
  - statiques, icônes et WASM SQLite en **cache d'abord** ;
  - **`/api/` jamais mis en cache** (licence toujours fraîche).
- Enregistrement du service worker en production dans `src/main.tsx`.
- Icônes générées par `scripts/generer-icones.py` (Pillow, sans dépendance réseau).

### Base locale réelle

- `public/workers/sqlite-worker.js` : SQLite WASM 3.50.4 + OPFS SAHPool, fichier `/presence-local.db`.
- Schéma complet : `meta`, `licence`, `configuration`, `utilisateurs`, `postes`, `badges`,
  `biometries`, `pointages`, `sync_queue`, `journal`.
- Actions du worker : `init`, `query`, `run`, `exec`, `transaction` (SAVEPOINT atomique),
  `exportFile`, `importFile`, `vider`.
- `src/lib/db.ts` : wrapper Promise, `transaction()`, export/import de la base, `journaliser()`.
- WASM servi depuis `public/vendor/sqlite/` : `sqlite3.mjs`, `sqlite3.wasm`,
  `sqlite3-opfs-async-proxy.js`.

### Licence signée Ed25519

- `server/licence.js` : génération de la paire de clés au premier lancement, signature de la charge
  `{v, code, statut, expire_le, server_time, nonce}`.
- `server/store.js` : registre SQLite serveur (`clients`, `evenements`, `journal`) avec `node:sqlite`.
- `server/server.js` : endpoints
  - `GET /api/sante`
  - `GET /api/licence/cle-publique`
  - `GET /api/licence?code=…` (lecture seule, anti-force-brute, réponses 404/403 signées ou non)
  - `GET /api/config/public` (adresse e-mail du compte de service, sans secret)
- `src/lib/licence.ts` : clé publique **épinglée**, vérification `crypto.subtle.verify('Ed25519')`,
  cache local vérifiable hors ligne, `date_max_vue`, `compteur_non_sync`, `estBloque()`
  (dont le contrôle des 14 jours dès qu'une configuration existe).
- `src/components/common/EcranBlocage.tsx` : écran total, sans aucun accès aux paramètres.
- `src/pages/Diagnostic/Diagnostic.tsx` : page temporaire de validation de l'étape 1.

### Outils d'administration du registre

```powershell
npm run code:creer -- RHCL-2026-0001 2027-12-31
npm run code:gerer -- lister
npm run code:gerer -- RHCL-2026-0001 suspendre
npm run code:gerer -- RHCL-2026-0001 actif
npm run code:gerer -- RHCL-2026-0001 supprimer
```

---

## 2. Démarrage (deux terminaux)

```powershell
# Terminal 1 — API interne
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm run api

# Terminal 2 — PWA
npm run dev
```

`vite.config.ts` proxie `/api` vers `http://127.0.0.1:8787` en dev **et** en preview.
En production, la PWA et l'API doivent être servies derrière le même domaine HTTPS.

Build de contrôle :

```powershell
npm run build
npm run lint
```

---

## 3. Validation effectuée

| Contrôle | Résultat |
|---|---|
| `npm run build` | OK |
| `npm run lint` | 0 erreur (2 avertissements `react-refresh` hérités du template) |
| PWA au lancement | `lang="fr"`, manifest chargé, service worker enregistré |
| SQLite | `SQLite WASM · OPFS SAHPool · v3.50.4` |
| Code inconnu | `Refus — Ce code client n'existe pas.` (`code_inconnu`) |
| Code actif signé | `OK — Licence valide et signée.`, code et expiration affichés |
| Cache hors ligne | `OK — Licence valide.` sans appel réseau |
| Données de test | effacées dans la PWA **et** code `RHCL-TEST-001` supprimé du registre |

Le contrôle des 14 jours sera validé à l'étape 5 : il ne s'applique qu'après qu'une
`configuration` a été commitée lors du wizard de l'étape 2.

---

## 4. ⚠️ Consigne critique : sauvegarde des clés

Les clés sont dans `server/data/keys/` (dossier exclu de Git) :

- `licence-private.pem` : **ne jamais transmettre ni committer** ;
- `licence-public.pem` : doit correspondre à `CLE_PUBLIQUE_EPINGLEE` dans `src/lib/licence.ts`.

Si `server/data/` est supprimé, de nouvelles clés sont générées et **toutes les licences déjà
distribuées deviennent invalides**. Avant tout déploiement : sauvegarder `server/data/keys/`
hors du poste de développement et documenter la procédure de rotation.

---

## 5. Limites connues de l'étape 1

- Une seule PWA ouverte par poste sur la même origine (contrainte OPFS SAHPool).
- Le contrôle des 14 jours n'est actif qu'après configuration complète (étape 2).
- Aucun écran métier (pointage, admin, Sheets) n'est encore implémenté : la page
  `Diagnostic` sera remplacée par le wizard à l'étape 2.
- Le backend d'écriture Google Sheets n'est pas encore implémenté (étape 5).
