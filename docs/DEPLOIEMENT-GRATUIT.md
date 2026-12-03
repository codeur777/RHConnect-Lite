> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).
>
> Pour un hébergement **gratuit, permanent et sans carte bancaire**, utiliser désormais
> [Cloudflare Workers + D1](./09-CLOUDFLARE.md). Cloudflare sert aussi les fichiers
> statiques, mais l’API et la base D1 remplacent le couple Express + SQLite local.

# RHConnect Lite — déploiement gratuit (démo réelle et durable)

**Public** : intégrateur qui veut montrer le kiosk en HTTPS public sans budget d’hébergement.
**Périmètre** : `RHConnect Lite/` uniquement.

---

## 1. Ce qui ne peut pas être déployé sur un hébergeur statique

Netlify, Vercel, GitHub Pages et Cloudflare Pages ne servent que des fichiers. Or RHConnect Lite a besoin :

- de l’API `/api/*` (licence Ed25519, registre SQLite, antidate, écriture Google) ;
- d’un disque persistant pour `server/data/registre.db`, la clé privée de licence et la clé du compte de service Google ;
- des en-têtes `Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp` sur **toutes** les réponses ;
- d’un service sans `304` sur `/workers/sqlite-worker.js` et `/vendor/sqlite/*`.

Un hébergeur « statique seul » est donc exclu. Les offres gratuites avec disque éphémère (Render, Railway, Fly.io sans volume) sont également à éviter : la base et la clé disparaissent au redémarrage.

Deux chemins gratuits fonctionnent réellement :

| Chemin | Durée | Coût | Carte | Usage |
|---|---|---|---|---|
| **A. Cloudflare Tunnel + Caddy local** | Immédiat, URL temporaire | 0 € | Non | Démo / validation chez le client |
| **B. Oracle Cloud Always Free + Caddy** | Permanent | 0 € | **Oui** (vérification) | Production légère multi-postes |
| **C. Cloudflare Workers + D1** | Permanent | 0 € | Non | Production légère, recommandé sans carte |

---

## 2. Chemin A — démo immédiate avec Cloudflare Tunnel

Le tunnel fournit le HTTPS public ; Caddy pose les en-têtes, sert le build et proxifie `/api`. Aucun compte Cloudflare, aucun domaine, aucune carte bancaire.

### 2.1 Prérequis sur le PC

- Node.js ≥ 22 et npm ≥ 10 ;
- `caddy.exe` (≥ 2.7) et `cloudflared.exe` (≥ 2026) ;
- clé Google dans `server/data/google-service-account.json` ;
- **aucune** variable `RHCL_SHEETS_TEST=1`.

### 2.2 Build et démarrage

```powershell
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm ci
npm run build
npm run lint

# API SQLite (port 8787)
npm run api

# Reverse proxy local (port 8090)
& 'C:\Users\HP\AppData\Local\Temp\opencode\rhcl-deploy\caddy.exe' run --config 'deploy\Caddyfile.tunnel' --adapter caddyfile

# Tunnel public
& 'C:\Users\HP\AppData\Local\Temp\opencode\rhcl-deploy\cloudflared.exe' tunnel --no-autoupdate --url http://127.0.0.1:8090
```

Le port **8090** est volontairement utilisé : le port 8080 est souvent occupé par un Apache/IIS local, ce qui masque Caddy sur IPv4.

Cloudflared affiche alors :

```text
Your quick Tunnel has been created! Visit it at:
https://mode-bestsellers-cleveland-objectives.trycloudflare.com
```

Cette URL change à chaque redémarrage du tunnel : c’est une démo, pas une adresse durable. L’ancienne URL `poultry-attending-salvation-municipality.trycloudflare.com` n’est plus valide après redémarrage du tunnel.

### 2.3 Contrôles obligatoires depuis l’URL publique

```powershell
$u = 'https://mode-bestsellers-cleveland-objectives.trycloudflare.com'
$r = Invoke-WebRequest "$u/" -UseBasicParsing
$r.Headers['Cross-Origin-Opener-Policy']   # same-origin
$r.Headers['Cross-Origin-Embedder-Policy'] # require-corp

$w = Invoke-WebRequest "$u/workers/sqlite-worker.js" -UseBasicParsing
$w.StatusCode                              # 200
$w.Headers['Cache-Control']                # no-store
$r2 = Invoke-WebRequest "$u/workers/sqlite-worker.js" -Headers @{ 'If-None-Match' = $w.Headers['ETag'] } -UseBasicParsing
$r2.StatusCode                             # 200, jamais 304

$c = Invoke-RestMethod "$u/api/config/public"
$c.mode_test                               # false
$c.compte_service                          # e-mail du compte de service Google
```

Dans le navigateur, `crossOriginIsolated` doit valoir `true` et `typeof SharedArrayBuffer` doit valoir `"function"`.

### 2.4 Parcours à jouer sur le poste de démonstration

1. Ouvrir l’URL publique dans un **profil navigateur neuf** : `/configurer` s’affiche.
2. Coller le lien du classeur ; dans « Nom de l’onglet (feuille) », saisir **`Sheet1`**, pas le nom du fichier. Aucun code client n’est demandé.
3. « Tester et continuer » doit répondre : *« Écriture validée ; la ligne d’essai a été supprimée. »*
4. Créer le compte Admin, puis dans ⚙️ : créer un poste (07:30 / 12:00–14:00 / 17:30) et un employé (sans mot de passe ni biométrie obligatoire).
5. Depuis la liste des employés, cliquer « Gérer la biométrie » : visage et/ou empreinte via le lecteur USB. Un modèle existant peut être remplacé après confirmation. Aucun code d’activation n’est généré ni remis.
6. Remettre le QR du badge, faire un pointage et vérifier `Sheet1` A:H **et** l’onglet `Synthèse`.

### 2.5 Limites

- le PC doit rester allumé et connecté ;
- l’URL change à chaque redémarrage ;
- un tunnel « nommé » avec URL fixe nécessite un domaine Cloudflare (payant) ;
- ne jamais utiliser ce mode comme unique hébergement de production.

### 2.6 Test multi-post effectué (ancien parcours avec code)

Le 30/11/2026, le parcours complet a été rejoué sur l’URL publique courante avec deux codes importés depuis Excel :

| Vérification | Résultat |
| --- | --- |
| `RHCL-2026-0501` (code non importé) | `404` sur `/api/licence`, aucun enregistrement local |
| `RHCL-2026-0001` | licence `ed25519-v1`, lien et onglet préremplis, écriture Google validée, Admin créé |
| `RHCL-2026-0002` | licence `ed25519-v1`, lien et onglet préremplis, écriture Google validée, Admin créé |
| Toast « Classeur préconfiguré… » | affiché en haut à droite |
| `crossOriginIsolated` / `SharedArrayBuffer` | `true` / disponible |
| Worker et WASM avec `If-None-Match` | `200`, `Cache-Control: no-store` |
| `/api/config/public` | `mode_test:false`, 16 colonnes de synthèse |

Chaque code est stocké côté serveur dans `registre.db` ; l’Excel des 500 codes n’est jamais servi aux postes.

---

## 3. Chemin B — hébergement durable gratuit (Oracle Cloud Always Free)

Offre Always Free retenue : VM **Ampere A1** (ARM, 4 OCPU / 24 Go RAM), 200 Go de stockage bloc, trafic sortant gratuit inclus. Aucune carte n’est débitée si l’on reste dans les limites.

### 3.1 Créer la machine

1. Créer un compte Oracle Cloud, puis une instance **VM.Standard.A1.Flex** (Ubuntu 24.04 ARM), 4 OCPU / 24 Go.
2. Ajouter une règle ingress : ports `80` et `443` ouverts depuis `0.0.0.0/0`.
3. Noter l’IP publique.
4. DNS : soit un domaine gratuit, soit une adresse `sslip.io` : `pointage.<IP-PUBLIQUE>.sslip.io` résout automatiquement vers l’IP. Exemple : `pointage.203.0.113.10.sslip.io`.

### 3.2 Installer l’application

```bash
sudo apt update && sudo apt upgrade -y
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
sudo apt install -y caddy

sudo mkdir -p /srv/rhconnect
cd /srv/rhconnect
npm ci
npm run build
npm run lint
```

Copier ensuite **tout** le dossier `server/` depuis le poste de référence vers `/srv/rhconnect/server/`, en conservant impérativement :

- `server/data/registre.db` (registre des codes et suivi 14 jours) ;
- `server/data/keys/licence-private.pem` (clé Ed25519 : si elle est perdue, toutes les licences déjà émises deviennent invalides) ;
- `server/data/google-service-account.json` (clé du compte de service Google, jamais envoyée au navigateur).

Ne pas régénérer ces fichiers sur le serveur : les licences et le classeur existants doivent continuer à fonctionner.

### 3.3 Service API systemd

```ini
# /etc/systemd/system/rhconnect-api.service
[Unit]
Description=RHConnect Lite API
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/srv/rhconnect
ExecStart=/root/.nvm/versions/node/v22.*/bin/node server/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now rhconnect-api
```

### 3.4 Caddy HTTPS

Copier `deploy/Caddyfile` dans `/etc/caddy/Caddyfile`, puis remplacer :

- `pointage.exemple.fr` par le vrai nom d’hôte (ou `pointage.<IP>.sslip.io`) ;
- `C:/RHConnect/dist` par `/srv/rhconnect/dist`.

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl restart caddy
```

Caddy obtient automatiquement un certificat Let’s Encrypt. Le modèle contient déjà :

- COOP/COEP sur toutes les réponses ;
- suppression de `If-None-Match` / `If-Modified-Since` et `Cache-Control: no-store` sur le Worker et le WASM ;
- `Content-Type: text/javascript` pour `.mjs` (indispensable sur Windows, utile ailleurs) ;
- `try_files {path} /index.html` pour les routes React (`/dashboard`, `/notifications`, …) ;
- proxy de `/api/*` vers `127.0.0.1:8787` sur le même domaine.

### 3.5 Contrôles après déploiement

Reprendre la section 2.3 avec la nouvelle URL, puis :

```bash
sudo systemctl status rhconnect-api
sudo journalctl -u rhconnect-api -n 50
curl -fsS https://pointage.<IP>.sslip.io/api/sante
```

Sauvegarder régulièrement `/srv/rhconnect/server/data` (base + clés). Une panne de ce dossier = perte des licences et des pointages en attente.

---

## 4. Pièges réellement rencontrés pendant la démo

| Symptôme | Cause | Correction |
|---|---|---|
| `Failed to load module script … MIME type of "text/plain"` sur `sqlite3.mjs` | Windows ne mappe pas `.mjs` dans Caddy | `header @mjs Content-Type "text/javascript"` (Caddy) ou `types { text/javascript mjs; }` (nginx) |
| Recharger `/configurer` ou `/dashboard` donne 404 | Serveur statique sans fallback React | `try_files {path} /index.html` (Caddy) / `try_files $uri $uri/ /index.html` (nginx) |
| La correction MIME ne prend pas effet dans le navigateur | Service worker en cache-first (`rhconnect-lite-v7`) | Incrémenter `CACHE` dans `public/sw.js` puis `npm run build` |
| Réponse `304` sur le Worker | Revalidation HTTP | En-têtes supprimés + `Cache-Control: no-store`, déjà dans les modèles |
| `crossOriginIsolated = false` | En-têtes absents sur une réponse | COOP/COEP globaux, y compris sur les routes `handle` |

---

## 5. Résultat de la démonstration du 29/11/2026

Déploiement réellement effectué avec le chemin A :

- URL publique : `https://poultry-attending-salvation-municipality.trycloudflare.com`
- `crossOriginIsolated = true`, `SharedArrayBuffer` disponible ;
- COOP `same-origin`, COEP `require-corp` ;
- Worker et WASM en `200` avec `Cache-Control: no-store`, même avec `If-None-Match` ;
- `/api/config/public` : `mode_test = false`, compte de service reconnu ;
- `/api/sante` : `ok = true` ;
- configuration d’un second poste (`RHCL-TEST-009`) via l’URL publique : test d’écriture réussi, ligne d’essai supprimée ;
- création du poste `Accueil` et de l’employé `Amina Diallo` (matricule `RHCL-2026-CE49EE1C58F8`) via l’interface publique ;
- lot de 4 pointages soumis depuis l’URL publique : `mode: "google"`, `synthese.lignes = 1`, `en_retard = 1` ;
- journal `Sheet1` A:H alimenté avec le code `RHCL-TEST-009` ;
- onglet `Synthèse` : `09:15`, `12:10`, `13:50`, `22:30`, retard total `135`, `EN RETARD`, `11:35` travaillées ;
- cellules H, I, J, K et M en rouge, L blanche (départ anticipé à 0).

---

## 6. Résumé de décision

- **Montrer maintenant au client** : chemin A. Cinq minutes, zéro compte, zéro coût.
- **Mettre en production** : chemin B. Oracle Always Free + Caddy + `sslip.io`, en conservant le dossier `server/data` d’origine.
- **Ne jamais** déployer seule une PWA statique ni activer `RHCL_SHEETS_TEST=1` sur un serveur public.
