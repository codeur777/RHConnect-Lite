<p align="center">
  <img src="./public/images/logo/rhconnect-lite.png" alt="RHConnect Lite" width="240" />
</p>

# RHConnect Lite

Pointage local avec synchronisation vers Google Sheets.

Application PWA autonome : la configuration, les employés et les pointages vivent dans une base
SQLite locale (OPFS), et seuls les pointages sont synchronisés vers un classeur Google Sheets via
une API Cloudflare Workers. Aucun code client n'est saisi par l'utilisateur.

> Ce dossier est le template de travail du projet. L'architecture, le plan de réalisation, les guides
> de déploiement et de test sont conservés localement dans le dossier `docs/`, volontairement absent
> du dépôt Git. Lire ces documents avant toute modification de code.

## Fonctionnalités

- Installation guidée : Google Sheet + compte Admin, en une seule transaction locale.
- Pointage par badge, visage ou empreinte (capture photo obligatoire pour le badge).
- File locale et synchronisation automatique vers Google Sheets.
- Pointage badge écrit en orange dans le classeur jusqu'à la décision Admin.
- Validation / rejet Admin, y compris hors connexion : la décision s'applique localement puis part automatiquement vers Google Sheets.
- Gestion des employés, des postes et des notifications.
- PWA installable, fonctionne hors connexion.

## Stack

- React 19 + TypeScript + Vite
- Tailwind CSS v4
- SQLite WASM (OPFS SAHPool) exécuté dans un Web Worker
- Cloudflare Workers + D1 (API Sheets et registre des installations)

## Démarrage

```bash
npm install
npm run dev
```

Autres scripts utiles :

```bash
npm run lint                    # analyse ESLint
npm run build                   # build de production (tsc + vite)
npm run preview                 # prévisualisation du build
npm run cloudflare:dev          # build + API Cloudflare en local
npm run cloudflare:deploy       # build + déploiement
```

## Identité visuelle

| Élément | Fichier | Usage |
| --- | --- | --- |
| Logo | `public/images/logo/rhconnect-lite.png` | Sidebar, page de connexion et accueil du pointage (non cliquable) |
| Favicon | `public/favicon.ico` (16/32/48) et `public/favicon.png` (48) | Onglet du navigateur |
| Icône Apple | `public/apple-touch-icon.png` (180) | Écran d'accueil iOS |
| Icônes PWA | `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | Manifeste et application installée |

Les fichiers sources fournis sont conservés hors du build, dans `design/` :

- `LOGO_RH_CONNECT2.png` (logo, fond transparent) ;
- `LOGO_RH_CONNECT2.jpg.jpeg` (favicon, fond blanc).

Les fichiers dérivés sont générés à partir de la même zone de dessin (261 × 135 px), redimensionnée
avec `System.Drawing` (HighQualityBicubic). Pour changer le logo : remplacer les fichiers dérivés
ci-dessus, puis **incrémenter `CACHE` dans `public/sw.js`** (par exemple
`rhconnect-lite-v14` → `v15`) afin que les anciennes icônes ne restent pas en cache.

Les liens d'icônes de `index.html` et du manifeste portent un paramètre `?v=2` : l'incrémenter
(`v=3`, `v=4`…) à chaque nouveau visuel pour forcer les navigateurs à recharger le favicon. Un
raccourci créé sur PC conserve l'ancienne icône (Windows la copie à sa création) : supprimer puis
recréer le raccourci après avoir rechargé le site, ou vider le cache d'icônes de Windows.

## Documentation

Les documents de référence (architecture et plan, étapes 1 à 5, déploiement Cloudflare, Google Sheets,
test de l'interface, refonte sans code client, ainsi que les documents historiques d'installation et
de runbook) sont conservés **localement** dans le dossier `docs/`. Ce dossier est exclu du dépôt Git :
il reste disponible sur le poste de travail mais n'est ni publié ni versionné sur GitHub.

## Licence

L'interface est dérivée de **TailAdmin React** (version gratuite), publiée sous licence MIT.
