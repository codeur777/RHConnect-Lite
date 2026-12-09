<p align="center">
  <img src="./public/images/logo/rhconnect-lite.png" alt="RHConnect Lite" width="240" />
</p>

# RHConnect Lite

Pointage local avec synchronisation vers Google Sheets.

Application PWA autonome : la configuration, les employés et les pointages vivent dans une base
SQLite locale (OPFS), et seuls les pointages sont synchronisés vers un classeur Google Sheets via
une API Cloudflare Workers. Aucun code client n'est saisi par l'utilisateur.

> Ce dossier est le template de travail du projet. L'architecture retenue et le plan de réalisation
> en 5 étapes sont décrits dans [`docs/00-ARCHITECTURE-ET-PLAN.md`](./docs/00-ARCHITECTURE-ET-PLAN.md).
> Lire ces documents avant toute modification de code.

## Fonctionnalités

- Installation guidée : Google Sheet + compte Admin, en une seule transaction locale.
- Pointage par badge, visage ou empreinte (capture photo obligatoire pour le badge).
- File locale et synchronisation automatique vers Google Sheets.
- Pointage badge écrit en orange dans le classeur jusqu'à la décision Admin.
- Validation / rejet Admin : comparaison photo de référence / capture, nettoyage de la ligne et du local.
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

- Architecture et plan : [`docs/00-ARCHITECTURE-ET-PLAN.md`](./docs/00-ARCHITECTURE-ET-PLAN.md)
- Étapes 1 à 5 : [`docs/01-ETAPE-1.md`](./docs/01-ETAPE-1.md), [`docs/02-ETAPE-2.md`](./docs/02-ETAPE-2.md), [`docs/03-ETAPE-3.md`](./docs/03-ETAPE-3.md), [`docs/04-ETAPE-4.md`](./docs/04-ETAPE-4.md), [`docs/05-ETAPE-5.md`](./docs/05-ETAPE-5.md)
- Déploiement gratuit (Cloudflare Workers + D1) : [`docs/09-CLOUDFLARE.md`](./docs/09-CLOUDFLARE.md)
- Google Sheets : [`docs/GUIDE-SHEETS.md`](./docs/GUIDE-SHEETS.md)
- Test de l'interface : [`docs/06-TEST-UI.md`](./docs/06-TEST-UI.md)
- Refonte sans code client : [`docs/00-REFONTE-SANS-CODE.md`](./docs/00-REFONTE-SANS-CODE.md)

Documents historiques : [`docs/INSTALLATION.md`](./docs/INSTALLATION.md),
[`docs/RUNBOOK.md`](./docs/RUNBOOK.md), [`docs/DEPLOIEMENT-GRATUIT.md`](./docs/DEPLOIEMENT-GRATUIT.md).

## Licence

L'interface est dérivée de **TailAdmin React** (version gratuite), publiée sous licence MIT.
