# RHConnect Lite — déploiement sur Oracle Cloud Always Free (Ubuntu 24.04 ARM)

Procédure complète pour une VM **VM.Standard.A1.Flex** (Ampere, 4 OCPU / 24 Go,
200 Go de stockage) avec **Ubuntu 24.04**, Node.js 22+, API Node en bouclage,
Caddy en reverse proxy HTTPS et sauvegardes SQLite.

---

## 0. Règles non négociables

1. **HTTPS obligatoire** : PWA, OPFS SAHPool (`SharedArrayBuffer`), caméra et WebAuthn.
2. **En-têtes sur TOUTES les réponses** (statique, `/api/*`, fallback React) :
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
3. **Jamais de `304`** sur `/workers/sqlite-worker.js` ni sur `/vendor/sqlite/*` :
   `Cache-Control: no-store`, suppression de `If-None-Match` / `If-Modified-Since`
   et des validateurs `ETag` / `Last-Modified` côté Caddy.
4. **API jamais exposée directement** : `127.0.0.1:8787` uniquement, derrière `/api/*`.
5. **Aucun secret dans le dépôt ni dans `dist/`** : `server/data/` est déjà ignoré par
   `.gitignore`. Le JSON du compte de service Google est déposé à la main sur la VM.
6. **Données conservées** : le workflow remplace `dist/`, `server/*.js`, `package.json`
   et `node_modules`, mais **ne touche jamais** à `server/data/`.

Le proxy Google ne reçoit plus d'identifiant en query string : n'ajoutez aucun
paramètre aux routes listées au § 7. Une seule VM peut servir plusieurs clients :
l'isolement est assuré par le jeton d'installation automatique envoyé dans
`X-RHConnect-Installation`, pas par une configuration globale. Chaque client
configure son propre classeur dans `/configurer`.

---

## 1. Architecture

```text
Navigateur (PWA, HTTPS)
        │  /                → dist/ (Caddy, file_server + fallback index.html)
        │  /manifest.webmanifest, /sw.js, /icons/*
        │  /workers/sqlite-worker.js, /vendor/sqlite/*  → no-store, jamais 304
        │  /api/*            → reverse_proxy 127.0.0.1:8787
        ▼
Caddy (:80 HTTP-01, :443 HTTPS, certificat Let's Encrypt automatique)
        ▼
systemd rhconnect-api → /usr/bin/node server/server.js (User=rhconnect)
        ▼
/srv/rhconnect/server/data/registre.db
/srv/rhconnect/server/data/comptes-service/*.json       (0600, hors git, 1 par client)
        ▼
Sauvegarde quotidienne → /var/backups/rhconnect (rétention 14 jours)
```

Fichiers fournis dans ce dossier :

| Fichier | Rôle |
|---|---|
| `deploy/oracle/Caddyfile` | Modèle HTTPS, en-têtes COOP/COEP, anti-304, proxy `/api` |
| `deploy/oracle/rhconnect-api.service` | Unité systemd de l'API Node |
| `deploy/oracle/installer.sh` | Installation idempotente sur la VM |
| `.github/workflows/deploy-oracle.yml` | Build Node 22 + SSH + déploiement |

---

## 2. Créer la VM Oracle

1. Oracle Cloud → **Create instance** → **VM.Standard.A1.Flex**, Ubuntu 24.04 ARM,
   4 OCPU / 24 Go, disque bloc 200 Go.
2. Réseau : ajouter des règles **ingress** :
   - `22/tcp` depuis **votre IP uniquement** (SSH) ;
   - `80/tcp` depuis `0.0.0.0/0` (défi HTTP-01 Let's Encrypt) ;
   - `443/tcp` depuis `0.0.0.0/0` (HTTPS).
3. Noter l'IP publique, puis choisir un **FQDN**. Sans domaine, utiliser `sslip.io` :

   ```text
   pointage.203.0.113.10.sslip.io   →   203.0.113.10
   ```

4. **Important** : `ORACLE_HOST` doit être ce FQDN, pas une adresse IP. Caddy
   n'obtient un certificat public que pour un nom DNS. Le FQDN doit aussi être
   résolvable depuis la machine qui lance SSH.
5. Test initial (remplacer l'IP et l'utilisateur Oracle) :

   ```bash
   ssh ubuntu@203.0.113.10 'uname -m && lsb_release -ds'
   # Doit afficher : aarch64 / Ubuntu 24.04.x LTS
   ```

---

## 3. Secrets GitHub Actions

Dans **Settings → Secrets and variables → Actions → New repository secret**,
créer exactement ces quatre secrets (jamais de fichier `.env` versionné) :

| Secret | Valeur |
|---|---|
| `ORACLE_HOST` | FQDN public, ex. `pointage.203.0.113.10.sslip.io` |
| `ORACLE_USER` | Utilisateur SSH Oracle, ex. `ubuntu` |
| `ORACLE_SSH_KEY` | Clé privée OpenSSH complète (PEM, sans passphrase ou via agent) |
| `ORACLE_APP_DIR` | Racine absolue, ex. `/srv/rhconnect` (pas d'espace) |

Génération d'une clé dédiée, si besoin :

```powershell
ssh-keygen -t ed25519 -C "rhconnect-oracle-deploy" -f "$env:USERPROFILE\.ssh\rhconnect_oracle"
Get-Content "$env:USERPROFILE\.ssh\rhconnect_oracle.pub"
```

Coller la **clé publique** dans `~/.ssh/authorized_keys` de la VM, puis la
**clé privée** dans le secret `ORACLE_SSH_KEY`. Ne jamais committer la clé privée.

---

## 4. Déploiement (workflow)

Le workflow `.github/workflows/deploy-oracle.yml` se déclenche sur `push` vers
`main` ou à la main (`Actions → Déployer sur Oracle Always Free → Run workflow`).
Tant que les quatre secrets ne sont pas renseignés, il s'achève en `success` avec
une notice « déploiement ignoré » : aucun SSH n'est tenté.

Il effectue, dans l'ordre :

1. `actions/setup-node` avec **Node.js 22** ;
2. `npm ci` puis `npm run build` (build Vite → `dist/`) sur le runner ;
3. construction d'une archive `dist/`, `server/`, `package.json`,
   `package-lock.json`, `deploy/oracle` **sans** `node_modules`, `server/data`,
   `.env*`, `*.pem` ni `*service-account*.json`, avec contrôle de sécurité ;
4. `scp` de l'archive vers la VM via `ORACLE_SSH_KEY` ;
5. extraction **sans écraser `server/data/`**, puis `deploy/oracle/installer.sh` ;
6. sur la VM : Node 22+, Caddy ≥ 2.7, `npm ci --omit=dev`, unité systemd,
   Caddyfile, UFW, timer de sauvegarde ;
7. contrôle final `curl https://$ORACLE_HOST/api/config/public`.

Pour forcer un redéploiement sans modifier le code :

```bash
git commit --allow-empty -m "chore: redéploiement Oracle" && git push origin main
```

### Build manuel équivalent (poste Windows)

```powershell
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm ci
npm run build
```

Résultat attendu : `dist/index.html`, `dist/manifest.webmanifest`,
`dist/sw.js`, `dist/workers/sqlite-worker.js`, `dist/vendor/sqlite/sqlite3.mjs`,
`dist/vendor/sqlite/sqlite3.wasm`, `dist/icons/*`.

### Installation manuelle sur la VM (si le workflow est indisponible)

```bash
sudo apt update
sudo apt install -y git
sudo git clone <URL_DU_DEPOT> /tmp/rhconnect-src
cd /tmp/rhconnect-src
sudo bash deploy/oracle/installer.sh pointage.203.0.113.10.sslip.io /srv/rhconnect
```

Copier ensuite `dist/`, `server/*.js`, `package.json` et `package-lock.json`
dans `/srv/rhconnect`, puis :

```bash
sudo bash /srv/rhconnect/deploy/oracle/installer.sh pointage.203.0.113.10.sslip.io /srv/rhconnect
```

---

## 5. Déposer les secrets Google sur la VM

Les clés JSON des comptes de service ne passent **jamais** par Git ni par le
workflow. Chaque client ayant son propre compte, on dépose **une clé par client**
dans `server/data/comptes-service/` (l'ancienne clé unique
`server/data/google-service-account.json` reste acceptée si vous migruez
progressivement).

Génération des comptes et des clés (sur une machine avec `gcloud`) :

```bash
PROJECT_ID=noted-tempo-466021-j0 PREFIXE=rhcl \
  ./deploy/google/creer-comptes-service.sh 100
```

Depuis le poste Windows (remplacer l'utilisateur et l'IP) :

```powershell
scp "C:\Secrets\comptes-service\*.json" ubuntu@203.0.113.10:/tmp/
ssh ubuntu@203.0.113.10 "sudo install -d -m 0700 -o rhconnect -g rhconnect /srv/rhconnect/server/data/comptes-service; sudo install -m 0600 -o rhconnect -g rhconnect /tmp/*.json /srv/rhconnect/server/data/comptes-service/; sudo rm -f /tmp/*.json; sudo systemctl restart rhconnect-api"
```

Vérification sur la VM :

```bash
ls -l /srv/rhconnect/server/data/comptes-service/
# rhcl-01.json  -rw------- rhconnect rhconnect
stat -c '%a %U:%G %n' /srv/rhconnect/server/data/comptes-service
# 700 rhconnect:rhconnect /srv/rhconnect/server/data/comptes-service

sudo systemctl status rhconnect-api --no-pager
sudo journalctl -u rhconnect-api -n 50 --no-pager
```

Ne jamais régénérer ce fichier sur la VM : il doit rester le même que celui
autorisé sur le classeur Google Sheet.

---

## 6. Contrôles obligatoires après déploiement

Copier/coller en bloc sur un poste PowerShell ou adapté en bash. Remplacer `RHCL_HOST` :

```powershell
$RHCL_HOST = 'pointage.203.0.113.10.sslip.io'

# En-têtes sur la page, l'API et le fallback React
curl.exe -sSI "https://$RHCL_HOST/" | Select-String -Pattern 'HTTP/','cross-origin-opener-policy','cross-origin-embedder-policy','strict-transport-security'
curl.exe -sSI "https://$RHCL_HOST/configurer" | Select-String -Pattern 'HTTP/','cross-origin-embedder-policy'
curl.exe -sSI "https://$RHCL_HOST/api/config/public" | Select-String -Pattern 'HTTP/','cache-control','cross-origin-opener-policy'
```

Attendu : `200`, `same-origin`, `require-corp`, `no-store` sur `/api/*`.

```powershell
# Worker et WASM : 200 avec If-None-Match, jamais 304
$w = curl.exe -sSI "https://$RHCL_HOST/workers/sqlite-worker.js" | Out-String
$etag = ($w -split "`r?`n" | Where-Object { $_ -match '^etag:' } | Select-Object -First 1) -replace '^etag:\s*',''
curl.exe -sS -o NUL -w "worker conditional: %{http_code}`n" -H "If-None-Match: $etag" "https://$RHCL_HOST/workers/sqlite-worker.js"
curl.exe -sSI "https://$RHCL_HOST/workers/sqlite-worker.js" | Select-String -Pattern 'HTTP/','cache-control','content-type'
curl.exe -sSI "https://$RHCL_HOST/vendor/sqlite/sqlite3.mjs" | Select-String -Pattern 'HTTP/','content-type','cache-control'
curl.exe -sSI "https://$RHCL_HOST/vendor/sqlite/sqlite3.wasm" | Select-String -Pattern 'HTTP/','content-type','cache-control'
```

Attendu : `worker conditional: 200`, `Cache-Control: no-store`,
`content-type: text/javascript` pour `.mjs` et `.js`,
`application/wasm` pour `.wasm`.

```powershell
# Configuration publique et API locale
curl.exe -sS "https://$RHCL_HOST/api/config/public"
ssh ubuntu@203.0.113.10 'curl -fsS http://127.0.0.1:8787/api/config/public'
```

Le champ `mode_test` doit valoir `false` : `RHCL_SHEETS_TEST` ne doit **jamais**
être positionné à `1` sur un serveur public.

Contrôle navigateur (DevTools → Console) :

```javascript
crossOriginIsolated          // true
typeof SharedArrayBuffer     // "function"
```

---

## 7. Endpoints exposés

Tous sont servis sous le même domaine HTTPS, par Caddy → `127.0.0.1:8787` :

| Méthode | Route | Usage |
|---|---|---|
| `GET` | `/api/config/public` | Configuration non secrète (compte de service, colonnes, mode) |
| `POST` | `/api/sheets/test` | Test d'écriture réel au classeur, ligne d'essai supprimée |
| `GET` | `/api/sheets/connexion` | Vérification que le poste peut encore synchroniser |
| `POST` | `/api/pointages` | Réception et déduplication des pointages |
| `GET` | `/api/client/export` | Export des données côté serveur |

Le proxy Google ne reçoit plus d'identifiant en query string : utiliser
uniquement ces cinq routes, sans paramètre d'identification ajouté.

---

## 8. Sauvegardes et restauration

`installer.sh` installe `/usr/local/sbin/rhconnect-backup` et un timer systemd
quotidien. La sauvegarde utilise `sqlite3 .backup` (cohérent même en mode WAL) et
inclut les clés JSON des comptes de service. Rétention : 14 jours.

```bash
sudo systemctl status rhconnect-backup.timer --no-pager
sudo systemctl list-timers rhconnect-backup.timer --no-pager
sudo /usr/local/sbin/rhconnect-backup
ls -lh /var/backups/rhconnect
sudo tar -tzf /var/backups/rhconnect/rhconnect-$(date +%F).tar.gz
```

Les archives contiennent un secret : les fichiers sont en `0600` dans un dossier
`0700`. Copier les archives hors de la VM dans un stockage chiffré.

Restauration (remplacer la date) :

```bash
sudo systemctl stop rhconnect-api
sudo tar -xzf /var/backups/rhconnect/rhconnect-2026-11-30.tar.gz -C /srv/rhconnect/server/data
sudo chown -R rhconnect:rhconnect /srv/rhconnect/server/data
sudo chmod 0700 /srv/rhconnect/server/data
sudo systemctl start rhconnect-api
curl -fsS https://pointage.203.0.113.10.sslip.io/api/config/public
```

---

## 9. Pare-feu

`installer.sh` configure UFW : SSH, 80 et 443. Les règles **OCI** du § 2 sont
également nécessaires : UFW seul ne suffit pas si la *security list* bloque le
port.

```bash
sudo ufw status verbose
# 22/tcp    ALLOW IN  Anywhere                   # OpenSSH
# 80/tcp    ALLOW IN  Anywhere                   # Caddy HTTP-01
# 443/tcp   ALLOW IN  Anywhere                   # RHConnect HTTPS
```

Durcir SSH après cette étape (remplacer l'IP) :

```bash
sudo ufw allow from 198.51.100.4 to any port 22 proto tcp
sudo ufw delete allow OpenSSH
sudo ufw status verbose
```

Vérifier le certificat :

```bash
echo | openssl s_client -servername pointage.203.0.113.10.sslip.io \
  -connect pointage.203.0.113.10.sslip.io:443 2>/dev/null \
  | openssl x509 -noout -dates -subject
```

---

## 10. PWA

Caddy sert depuis `/srv/rhconnect/dist` :

```bash
curl -sSI https://pointage.203.0.113.10.sslip.io/manifest.webmanifest | head -n 1
curl -sSI https://pointage.203.0.113.10.sslip.io/sw.js | head -n 1
curl -sSI https://pointage.203.0.113.10.sslip.io/icons/icon-192.png | head -n 1
```

Attendu : `HTTP/2 200` pour les trois. Vérifier dans Chrome :
**DevTools → Application → Manifest** sans erreur, **Service Workers** actif,
puis installer l'application (icône d'installation dans la barre d'adresse).

Si l'interface affichée est ancienne après un déploiement : le service worker
met en cache l'ancien build. Incrémenter `CACHE` dans `public/sw.js` puis
rebuild/redeploy ; sur le poste, faire un « hard reload » ou désactiver
temporairement le service worker.

---

## 11. Dépannage

| Symptôme | Cause probable | Correction |
|---|---|---|
| `304` sur `sqlite-worker.js` | Revalidation conditionnelle non supprimée | Vérifier `@rhcl_assets` dans `/etc/caddy/Caddyfile`, puis `sudo systemctl reload caddy` |
| `Failed to load module script … text/plain` sur `sqlite3.mjs` | MIME incorrect | Vérifier `@mjs` → `Content-Type: text/javascript`, puis recharger sans cache |
| `crossOriginIsolated = false` | COOP/COEP absent sur une réponse | Vérifier le bloc `header` global du Caddyfile sur `/`, `/api/*` et le fallback |
| `/configurer` donne 404 | Fallback React absent | Vérifier `try_files {path} /index.html` dans le `handle` statique |
| `502` sur `/api/*` | API arrêtée ou mauvais port | `sudo systemctl status rhconnect-api`, `journalctl -u rhconnect-api -n 50` |
| Caddy ne obtient pas de certificat | DNS non propagé ou port 80 fermé | Vérifier `dig +short <HOST>`, règle ingress 80 et `sudo ufw status` |
| Test de classeur en échec | Clé Google absente / permissions | Vérifier `ls -l server/data/comptes-service/`, l'e-mail affiché par le Wizard et le partage du Sheet en Éditeur |
| `npm ci` échoue sur la VM | `package-lock.json` absent ou obsolète | Redéployer depuis le workflow ou régénérer le lock localement puis `git push` |
| Service API ne démarre pas | Chemin Node erroné ou droits | `systemctl cat rhconnect-api`, `stat -c '%U:%G %a' /srv/rhconnect/server/data` |

---

## 12. Commandes utiles

```bash
HOST="pointage.203.0.113.10.sslip.io"
APP_DIR="/srv/rhconnect"

# État des services
sudo systemctl status rhconnect-api caddy rhconnect-backup.timer --no-pager

# Logs
sudo journalctl -u rhconnect-api -f
sudo journalctl -u caddy -n 100 --no-pager

# Redémarrage complet
sudo systemctl restart rhconnect-api caddy

# Validation Caddy après modification manuelle
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy

# Contrôle final
curl -fsS "https://$HOST/api/config/public"
```

Rollback : annuler le commit sur `main` et laisser le workflow redéployer.
`server/data/` n'est jamais remplacé, donc la base et le secret restent intacts.
