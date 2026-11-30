# RHConnect Lite — fichiers de déploiement

| Fichier | Usage |
|---|---|
| `Caddyfile` | Reverse proxy HTTPS recommandé (Caddy ≥ 2.7). Remplacer le domaine et la racine. |
| `Caddyfile.tunnel` | Démo gratuite : Caddy local derrière Cloudflare Tunnel (voir `docs/DEPLOIEMENT-GRATUIT.md`). |
| `nginx.conf` + `nginx-headers.conf` | Variante nginx (TLS via certbot). Le snippet d'en-têtes doit être inclus dans **chaque** `location`. |
| `deploy.ps1` | Build + copie `dist/`, code serveur (sans `server/data`) et agent sur un serveur Windows. |
| `installer-windows.ps1` | Installation poste Windows : agent loopback, jeton, service nssm, raccourci PWA. |

## Règles non négociables

1. **HTTPS** : PWA, OPFS SAHPool (`SharedArrayBuffer`), caméra et WebAuthn.
2. **En-têtes** sur toutes les réponses :
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
3. **Jamais de `304`** sur `/workers/sqlite-worker.js` ni `/vendor/sqlite/*` : `Cache-Control: no-store` + suppression de `If-None-Match` / `If-Modified-Since` côté reverse proxy. En dev/preview, le plugin `sansRevalidation()` de `vite.config.ts` s'en charge.
4. **`/api/*`** est proxifié sur `127.0.0.1:8787`, jamais mis en cache.

Les modèles Caddy et nginx imposent aussi `Content-Type: text/javascript` pour `.mjs` et un
fallback `index.html` pour les routes React. Voir `docs/DEPLOIEMENT-GRATUIT.md` pour le pas-à-pas
de déploiement gratuit (démo Cloudflare Tunnel et hébergement durable Oracle Always Free).he, jamais exposé directement.
5. **Aucune clé privée** dans `dist/` : `licence-private.pem` et `google-service-account.json` restent dans `server/data/`.

## Démarrage rapide

```powershell
# Serveur
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Origine "https://pointage.exemple.fr" -Cible "C:\RHConnect" -InstallApiService

# Poste client
powershell -ExecutionPolicy Bypass -File deploy\installer-windows.ps1 -Origine "https://pointage.exemple.fr"
```

Voir `docs/INSTALLATION.md` pour la procédure complète et `docs/RUNBOOK.md` pour les incidents (notamment `sheets_obsolete` et le worker en `304`).
