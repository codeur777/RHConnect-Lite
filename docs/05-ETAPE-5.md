> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).

# Étape 5 — Synchronisation Sheets, anti-triche, export Excel et déploiement

**Statut** : implémentée et validée le 26 novembre 2026 (intégration Google réelle non testable ici : proxy validé en mode `RHCL_SHEETS_TEST=1`).
**Périmètre** : uniquement `RHConnect Lite/`. Aucune modification de `presence-test/` ni de `presence-saas/`.

---

## 1. Ce qui a été livré

| Brique | Fichier | Rôle |
|---|---|---|
| File de synchronisation | `src/lib/sync.ts` | lot de 50, retry/backoff exponentiel (2 s → 1 h), déduplication serveur par ID, ping quand la file est vide |
| Colonnes figées | `server/sheets.js` (`COLONNES`) | A:H = `Horodatage | Code client | Type | Méthode | Identité | Statut | ID | Synchronisé le` |
| Statut métier | `src/lib/pointages.ts` (`statutMetier()`) | `arrivee`/`reprise` → `present`, `pause` → `en_pause`, `depart` → `absent` ; l'état local `statut_sync` reste hors du Sheet |
| Proxy Sheets | `server/sheets.js` | écritures côté serveur avec compte de service ; le navigateur ne connaît ni la clé JSON ni le classeur cible choisi |
| Anti-injection | `server/sheets.js` (`sansFormule()`) | toute valeur commençant par `=`, `+`, `-`, `@` est préfixée par `'` avant écriture Sheet et export |
| Rejet serveur | `server/server.js` | `/api/pointages` refuse tout statut hors `present`/`en_pause`/`absent` (HTTP 400 `pointage_invalide`) |
| Contrôle 14 jours | `src/lib/licence.ts` (`estBloque()`) + `server/store.js` | écran total dès 14 jours sans connexion Sheets ; levée uniquement par réactivation signée ou écriture Sheets réussie |
| Garde globale | `src/components/common/RequireRole.tsx` | contrôle licence **avant** toute synchronisation (un ping ne doit jamais masquer le blocage), puis sync au lancement / retour réseau ; écran total y compris `⚙️` |
| Export Excel | `src/lib/export.ts` + `GET /api/client/export` | `.xlsx` A:H avec ExcelJS, source serveur prioritaire, repli local hors ligne |
| Sauvegarde | `src/components/pointage/Parametres.tsx` + `public/workers/sqlite-worker.js` | export/import de `presence-local.db` via `exporterBase()` / `importerBase()` |
| Journal d'audit | table `journal` (local) + table `journal` (serveur) |`licence_validee`, `sheets_connexion`, `sheets_sync_ok`, `sheets_sync_echec`, `export_serveur`, etc. (20 derniers événements affichés dans le ⚙️) |
| Isolation OPFS | `vite.config.ts` | COOP `same-origin` + COEP `require-corp` ; plugin `sansRevalidation()` : aucune réponse `304` sur `/workers/` et `/vendor/sqlite/` |
| Service worker | `public/sw.js` | cache `rhconnect-lite-v5`, `/api/` jamais mis en cache, enregistré seulement en production |

---

## 2. Flux de synchronisation

1. `enregistrerPointage()` écrit en **une seule transaction** : `pointages`, `sync_queue`, compteur anti-triche, journal.
2. `synchroniserMaintenant()` lit la file (`prochaine_tentative <= maintenant`) et envoie `POST /api/pointages` avec le statut métier.
3. Le serveur :
   - vérifie licence active, classeur configuré, délai 14 jours, format UUID, horloge, types/méthodes/statuts ;
   - élimine les ID déjà reçus (`pointages_recus`) et les doublons du lot ;
   - appelle l'API Google Sheets avec le compte de service ;
   - n'enregistre en base que si l'écriture Sheets a réussi.
4. Le navigateur ne marque `statut_sync = 'sync'`, ne vide la file et ne rafraîchit `derniere_connexion_sheets` **qu'après** confirmation serveur.
5. En cas d'échec réseau ou HTTP : `tentatives + 1`, `dernier_erreur`, `prochaine_tentative = min(3600, 2^(tentatives+1))` secondes, journal `sheets_sync_echec`. Aucune donnée locale n'est perdue.
6. File vide : `GET /api/sheets/connexion?code=…` prouve la connexion et rafraîchit le compteur 14 jours (`sheets_ping`).

**Colonne F** : jamais `statut_sync`. **Colonne H** : horodatage de synchronisation (local ou serveur), pas un statut texte.

---

## 3. Contrôle des 14 jours et réactivation

- Le compteur repose sur `meta.derniere_connexion_sheets` (local) et `clients.derniere_connexion_sheets` (serveur).
- Un poste qui n'a ni écriture Sheets ni ping depuis plus de 14 jours affiche :

  > **Application bloquée** — Plus de 14 jours sans connexion au Google Sheet. Application bloquée. Motif : `sheets_obsolete`.

  Aucun menu, aucun `⚙️`, aucun pointage : seul le bouton **Réessayer la vérification** reste accessible.
- La réactivation est une **action plateforme** : `npm run code:gerer -- CODE suspendu` puis `npm run code:gerer -- CODE actif`.
  Le serveur signe alors `reactivation_le` dans la licence； au prochain `Réessayer`, le poste vérifie la signature, enregistre `reactivation_licence` dans `meta`, remet `derniere_connexion_sheets` à l'heure courante et lève le blocage.
- Une simple réponse `/api/licence` **sans** `reactivation_le` ne lève pas le blocage : c'est volontaire, pour empêcher un poste inactif de se réhabiliter tout seul.

---

## 4. Export et sauvegarde

- **Export serveur** : `GET /api/client/export?code=CODE` renvoie les A:H déjà écrites dans le Sheet.
- **Export navigateur** : bouton `⬇️ Exporter (.xlsx)` du ⚙️ → ExcelJS → `pointages-CODE-AAAA-MM-JJ.xlsx`. Repli sur la base locale si le serveur est injoignable.
- **Sauvegarde** : l'export manuel `.db` a été retiré de l'interface ; l'import d'un fichier `presence-local-AAAA-MM-JJ.db` existant reste disponible via `Partir d'une ancienne configuration ?`.
- **Restauration** : `Partir d'une ancienne configuration ?` → fichier → validation du Sheet → `importerBase()`. **Changer de domaine rend l'OPFS précédent inaccessible** : importer le fichier avant toute migration d'origine.

---

## 5. Validation effectuée

| Contrôle | Résultat |
|---|---|
| Wizard → Admin → poste `Production` → employée `Claire Martin` → 2 pointages | OK |
| Sync automatique au lancement + bouton `Synchroniser maintenant` | OK, `statut_sync = sync`, `sheet_ligne_id` renseigné |
| Ping sans file (`Connexion au Google Sheet confirmée.`) | OK |
| Forcer 14 jours : `derniere_connexion_sheets = now − 15 j` côté serveur **et** local | Écran total, `sheets_obsolete`, `⚙️` absent |
| `RHCL-TEST-007 suspendu` → `actif` → `Réessayer` | `reactivation_le` signé = `2026-11-26T23:07:19.546Z`, blocage levé, `meta.reactivation_licence` enregistré |
| Doublon envoyé deux fois avec le même ID | 1ère écriture `synchronises`, 2ᵉ `deja_synchronises` |
| `Identité = '=SUM(1+1) …` | Stocké `'=SUM(1+1) …` dans le Sheet et l'export (apostrophe protectrice) |
| `statut = 'en_attente'` | HTTP 400 `{"erreur":"pointage_invalide"}` |
| Export `.xlsx` lu avec ExcelJS | En-têtes A:H exacts, statuts `present`/`absent`/`en_pause`, aucun `statut_sync` |
| Sauvegarde/restauration `presence-local.db` (212 992 octets) | `importerBase()` OK, 2 utilisateurs / 2 pointages conservés après rechargement |
| Isolation navigateur | `crossOriginIsolated = true`, `typeof SharedArrayBuffer = "function"`, worker 200, SQLite WASM 3.50.4 / OPFS SAHPool, aucune réponse `304` sur le worker |
| `npm run build` / `npm run lint` | OK après nettoyage (0 erreur, 2 avertissements `react-refresh` hérités) |

**Limites d'environnement** : pas de classeur Google réel partagé avec le compte de service (mode test local utilisé), caméra/vivacité non testable ici, SDK lecteur d'empreinte fabricant absent (agent validé en simulation DEV uniquement).

---

## 6. Déploiement

Voir `docs/09-CLOUDFLARE.md` pour la production actuelle. `docs/INSTALLATION.md`, `docs/GUIDE-SHEETS.md` et `docs/RUNBOOK.md` décrivent l’ancienne architecture ; les modèles Caddy/nginx et les scripts Windows ont été supprimés avec `deploy/`.

**Rappel critique** : en production, le worker SQLite et les fichiers WASM doivent être servis avec `Cache-Control: no-store` et **sans** réponse `304`. Chrome refuse un `304` (corps vide) pour le module d'un Worker → `Erreur du worker SQLite` et perte de la base OPFS. En production, `worker/index.js` et `public/_headers` appliquent cette règle (voir `docs/09-CLOUDFLARE.md`).
