> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).

# RHConnect Lite — Installation et mise en production

**Public** : intégrateur de la plateforme. **Périmètre** : `RHConnect Lite/` uniquement.

---

## 1. Prérequis

| Élément | Version / note |
|---|---|
| Node.js | ≥ 22 (API `node:sqlite` ; avertissement `ExperimentalWarning` attendu) |
| npm | ≥ 10 |
| Domaine HTTPS | obligatoire : PWA, OPFS SAHPool (`SharedArrayBuffer`) et caméra |
| Reverse proxy | Caddy ≥ 2.7 ou nginx avec certificat TLS |
| Google | compte de service avec accès au classeur du client (voir `docs/GUIDE-SHEETS.md`) |
| Postes Windows | Windows 10/11, Node.js embarqué ou installé, lecteur d'empreinte + SDK fabricant si utilisé |

En développement local, `http://localhost` est toléré par le navigateur. **Chez un client, HTTP est interdit.**

---

## 2. Build et arborescence de production

```powershell
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm ci
npm run build
npm run lint
```

Le build produit `dist/` :

```text
dist/
  index.html, manifest.webmanifest, sw.js
  assets/                         # bundle React (pas de clé de compte de service)
  workers/sqlite-worker.js        # ne jamais renvoyer 304
  vendor/sqlite/sqlite3.mjs, sqlite3.wasm, sqlite3-opfs-async-proxy.js
  models/face-api/                # modèles locaux, aucun pixel persisté
  icons/
```

L'API reste hors de `dist/` :

```text
C:\RHConnect\
  dist\                                   # contenu de dist/
  server\                                 # server.js, store.js, sheets.js, licence.js, scripts\
  server\data\registre.db                 # registre des codes (à sauvegarder)
  server\data\keys\licence-private.pem    # clé Ed25519 (NE JAMAIS supprimer sans réémettre les licences)
  server\data\google-service-account.json # clé JSON Google (hors web, 0600)
  RHConnectAgent\                         # service loopback empreinte
  deploy\                                 # Caddyfile / nginx.conf / scripts
```

Vérifier qu'aucune clé privée n'est dans le bundle :

```powershell
Select-String -Path dist\assets\*.js -Pattern "BEGIN PRIVATE KEY","private_key" -SimpleMatch
```

---

## 3. API (registre + proxy Sheets)

Lancer manuellement pour un test :

```powershell
cd C:\RHConnect
node server\server.js
```

Écoute par défaut `127.0.0.1:8787`. En production, **ne pas définir `RHCL_SHEETS_TEST`** : sinon les écritures Sheets sont simulées. Vérifier :

```powershell
Invoke-RestMethod http://127.0.0.1:8787/api/sante
Invoke-RestMethod http://127.0.0.1:8787/api/config/public   # mode_test doit être false
```

Service Windows (exemple avec `nssm`) :

```powershell
nssm install RHConnectLiteAPI "C:\Program Files\nodejs\node.exe" "C:\RHConnect\server\server.js"
nssm set RHConnectLiteAPI AppDirectory C:\RHConnect
nssm set RHConnectLiteAPI AppEnvironmentExtra "GOOGLE_SERVICE_ACCOUNT_KEY=C:\RHConnect\server\data\google-service-account.json"
nssm set RHConnectLiteAPI AppStdout C:\RHConnect\logs\api-out.log
nssm set RHConnectLiteAPI AppStderr C:\RHConnect\logs\api-err.log
nssm start RHConnectLiteAPI
```

Le registre est en lecture seule depuis la PWA. Créer un code :

```powershell
npm run code:creer -- CLI-2026-0001 2027-12-31
```

---

## 4. HTTPS et en-têtes obligatoires

Deux en-têtes sont **indispensables** pour `SharedArrayBuffer` (SQLite WASM / OPFS SAHPool) :

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Et une règle non négociable :

```text
/workers/sqlite-worker.js  et  /vendor/sqlite/*
→ Cache-Control: no-store, jamais de réponse 304
```

Un `304` sur le worker module produit : `Error: Erreur du worker SQLite` (`worker.onerror`) et la base OPFS devient inaccessible.

### 4.1 Caddy (recommandé)

Copier `deploy/Caddyfile`, remplacer `pointage.exemple.fr`, puis :

```powershell
caddy validate --config deploy\Caddyfile
caddy run --config deploy\Caddyfile
```

Le modèle :

```caddyfile
pointage.exemple.fr {
    encode zstd gzip
    header {
        Cross-Origin-Opener-Policy "same-origin"
        Cross-Origin-Embedder-Policy "require-corp"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "no-referrer"
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
    }

    @rhcl_assets path /workers/* /vendor/sqlite/*
    request_header @rhcl_assets -If-None-Match
    request_header @rhcl_assets -If-Modified-Since
    header @rhcl_assets Cache-Control "no-store"

    handle /api/* {
        reverse_proxy 127.0.0.1:8787
    }

    handle {
        root * C:\RHConnect\dist
        file_server
    }
}
```

`request_header` supprime les en-têtes conditionnels de la requête : le serveur répond donc `200` avec un corps, même si le navigateur avait un cache.

### 4.2 nginx

Copier `deploy/nginx.conf` dans `/etc/nginx/conf.d/rhconnect.conf`, adapter `server_name`, `root` et le certificat, puis :

```bash
nginx -t && systemctl reload nginx
```

Points clés du modèle : `if_modified_since off;` et `etag off;` dans les `location` worker/WASM, `add_header Cache-Control "no-store" always;`, `proxy_pass http://127.0.0.1:8787;` pour `/api/`.

---

## 5. Vérification après déploiement

Dans la console du navigateur (poste installé) :

```js
crossOriginIsolated                  // true
typeof SharedArrayBuffer             // "function"
await (await fetch('/workers/sqlite-worker.js')).status   // 200
```

Puis contrôler les en-têtes réseau :

```powershell
$rep = Invoke-WebRequest -Uri "https://pointage.exemple.fr/workers/sqlite-worker.js" -Headers @{"If-None-Match"='"abc"'} -UseBasicParsing
$rep.StatusCode                       # 200 (jamais 304)
$rep.Headers['Cross-Origin-Embedder-Policy']  # require-corp
$rep.Headers['Cache-Control']         # no-store
```

Checklist :

- [ ] `npm run build` et `npm run lint` OK.
- [ ] `/api/config/public` → `mode_test: false`.
- [ ] `/api/licence/cle-publique` → clé publique épinglée `MCowBQYDK2VwAyEACnuDUvgtBvvqUjmwrugtXCWYq+801S0to/xjSSnz0rY=`.
- [ ] PWA installable (manifest + service worker `rhconnect-lite-v5`).
- [ ] Aucune erreur console ; un seul onglet PWA par poste (OPFS SAHPool).
- [ ] Test Sheet réel : `POST /api/sheets/test` puis un pointage ; ligne A:H visible dans le classeur client.
- [ ] Sauvegarde `server/data/registre.db` et `licence-private.pem` hors du serveur web.

---

## 6. Installateur poste Windows

Script : `deploy/installer-windows.ps1`. Il :

1. vérifie Node.js ;
2. copie `RHConnectAgent` dans `C:\RHConnect\RHConnectAgent` ;
3. crée le jeton loopback `agent-token.txt` (droits utilisateur courant uniquement) ;
4. enregistre le service d'agent avec `nssm` si disponible (sinon affiche la commande manuelle) ;
5. configure `RHCL_ORIGINS` avec l'origine HTTPS de production ;
6. ajoute un raccourci « RHConnect Lite » vers l'URL HTTPS (PWA installable depuis le navigateur).

Usage :

```powershell
powershell -ExecutionPolicy Bypass -File deploy\installer-windows.ps1 -Origine "https://pointage.exemple.fr"
```

Le SDK fabricant n'est pas fourni : déposer son module et renseigner `RHCL_FINGERPRINT_SDK` comme décrit dans `RHConnectAgent/README.md`. La simulation (`RHCL_ALLOW_SIMULATION=1`) est **interdite en production**.

---

## 7. Origine et sauvegarde

Changer de domaine rend la base OPFS existante inaccessible. Avant toute migration :

1. se procurer un fichier `presence-local-*.db` exporté auparavant (l'application
   n'expose plus d'export manuel depuis les Paramètres) ;
2. installer la PWA sur la nouvelle origine ;
3. sur `/configurer`, ouvrir `Partir d'une ancienne configuration ?` puis
   restaurer le fichier ;
4. recharger la page, vérifier employés + pointages + licence.

Côté serveur, sauvegarder régulièrement `server/data/registre.db` **et** `server/data/keys/`. Perdre la clé privée impose de réémettre toutes les licences.
