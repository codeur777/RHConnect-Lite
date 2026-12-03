> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Le dossier `deploy/` a été supprimé (Caddy, nginx, Oracle, Windows). Pour la production, suivre [09-CLOUDFLARE.md](./09-CLOUDFLARE.md).

# RHConnect Lite — Runbook opérationnel

**Public** : support plateforme. **Périmètre** : `RHConnect Lite/` uniquement.

---

## 1. Contrôles de routine

```powershell
# Santé API et mode Sheets
Invoke-RestMethod http://127.0.0.1:8787/api/sante
Invoke-RestMethod http://127.0.0.1:8787/api/config/public   # mode_test = false en production

# Codes clients, statuts, dernières connexions
cd "C:\RHConnect"
npm run code:gerer -- lister

# Journaux serveur (SQLite)
node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; const db=new DatabaseSync('server/data/registre.db'); console.table(db.prepare('SELECT * FROM journal ORDER BY rowid DESC LIMIT 20').all()); db.close();"
```

Côté poste (⚙️ Admin) : **Journal d'audit (20 derniers événements)**, état de la file (`en_attente`, `en_erreur`), dernière connexion Sheets.

---

## 2. Blocage `sheets_obsolete` (14 jours)

**Symptôme** : écran « Application bloquée », motif `sheets_obsolete`, `⚙️` inaccessible.

**Diagnostic serveur** :

```powershell
npm run code:gerer -- lister
# regarder derniere_connexion_sheets et reactivation_le
```

**Réactivation** (seule action qui lève le blocage sans écriture Sheets) :

```powershell
npm run code:gerer -- CLI-2026-0001 suspendu
npm run code:gerer -- CLI-2026-0001 actif
npm run code:gerer -- lister   # reactivation_le doit être renseigné
```

Ensuite, sur le poste : **Réessayer la vérification**. La licence signée contient `reactivation_le` ; le poste enregistre `meta.reactivation_licence` et remet `derniere_connexion_sheets` à l'heure courante.

⚠️ Un simple redémarrage, un ping ou une réponse `/api/licence` sans `reactivation_le` **ne lève pas** le blocage. C'est volontaire.

**Si le blocage revient immédiatement** : vérifier l'horloge du poste (tolérance 5 min), la connectivité vers `/api`, puis lancer une synchronisation réussie (écriture Sheets ou ping).

---

## 3. Autres blocages licence

| Motif | Signification | Action |
|---|---|---|
| `code_inconnu` | code absent du registre | créer le code (`npm run code:creer`) |
| `code_suspendu` | statut `suspendu` côté serveur | repasser `actif` (génère `reactivation_le`) |
| `code_expire` | date dépassée | prolonger via `creer-code`/registre puis réactiver |
| `signature_invalide` | clé publique ou charge modifiée | vérifier `licence-private.pem`, réémettre la licence |
| `horloge_reculee` | poste en retard de > 5 min sur l'heure serveur connue | synchroniser l'heure (NTP) |
| `licence_invalide` | > 50 pointages non synchronisés ou trop de tentatives API | rétablir le réseau puis synchroniser |

---

## 4. Synchronisation en échec

1. Lire le journal local (⚙️) : `sheets_sync_echec`, `dernier_erreur`, `prochaine_tentative`.
2. Lire le journal serveur : `sheets_sync_echec`, `sheets_test_echec`.
3. Tester manuellement :

```powershell
$code = "CLI-2026-0001"
Invoke-RestMethod "http://127.0.0.1:8787/api/sheets/connexion?code=$code"
Invoke-RestMethod "http://127.0.0.1:8787/api/client/export?code=$code"
```

4. Vérifier `docs/GUIDE-SHEETS.md` § 7. Les pointages restent en file locale : **ne jamais supprimer `sync_queue` pour « réparer »**.
5. Après correction, cliquer **Synchroniser maintenant** dans ⚙️ → Pointages (ou attendre le backoff / le retour réseau).

---

## 5. Worker SQLite / OPFS

**Symptôme** : `Error: Erreur du worker SQLite`, `worker.onerror`, écran « Ouverture du poste… » bloqué.

**Cause connue** : réponse `304` sur `/workers/sqlite-worker.js` ou `/vendor/sqlite/*` (corps vide refusé comme module de Worker).

**Contrôle** :

```powershell
$rep = Invoke-WebRequest -Uri "https://pointage.exemple.fr/workers/sqlite-worker.js" -Headers @{"If-None-Match"='"abc"'} -UseBasicParsing
$rep.StatusCode   # doit être 200
$rep.Headers['Cache-Control']   # no-store
```

**Correctifs** :

- production : Cloudflare sert ces fichiers via le Worker avec `no-store` et sans revalidation conditionnelle (`worker/index.js`, `public/_headers`, `wrangler.toml`) — voir `docs/09-CLOUDFLARE.md` ;
- dev/preview : le plugin `sansRevalidation()` de `vite.config.ts` le fait automatiquement ;
- incrémenter `CACHE` dans `public/sw.js` après tout changement du worker.

**Contrainte OPFS SAHPool** : un seul onglet PWA par origine. Ouvrir un second onglet peut rendre la base inaccessible. Changer de domaine rend la base précédente invisible → export/import (§ 6).

---

## 6. Sauvegarde et restauration

**Préventif** : ⚙️ → `⬇️ Télécharger la base` puis archiver `presence-local-AAAA-MM-JJ.db` hors du poste. Il contient licence, comptes, biométrie chiffrée et pointages.

**Automatique** : ⚙️ → `Copie automatique de la base` → choisir le dossier du poste. Une copie datée est écrite chaque matin (06:00 par défaut) dans `RHConnect-Lite-Sauvegardes`, si RHConnect Lite est ouvert ; une copie manquée est rattrapée à la prochaine ouverture. La section affiche le dossier et la dernière copie. Le bouton manuel reste disponible.

**Restauration** : ⚙️ → `Choisir un fichier` → confirmer → recharger la page. Vérifier employés, pointages, licence.

Côté serveur, sauvegarder ensemble :

```text
server/data/registre.db
server/data/keys/licence-private.pem
server/data/google-service-account.json
```

Perdre `licence-private.pem` impose de réémettre **toutes** les licences (la clé publique est épinglée dans le bundle).

---

## 7. Agent d'empreinte

- `GET http://127.0.0.1:37841/health` → `lecteur_id`, `mode`.
- `mode = simulation` en production = incident : couper `RHCL_ALLOW_SIMULATION` et redémarrer le service.
- Origine refusée (`403`) : mettre à jour `RHCL_ORIGINS` avec l'origine HTTPS exacte, puis redémarrer.
- Jeton perdu : régénérer `agent-token.txt` (service arrêté) et le ressaisir dans ⚙️ → Agent d'empreinte.
- Changement de `lecteur_id` → ré-enrôlement obligatoire des employés concernés.

---

## 8. Réactivation « d'urgence » sans réécriture Sheets

Dernier recours si le proxy Google est indisponible plus de 14 jours mais que la licence doit rester utilisable : faire une **réactivation plateforme** (§ 2), puis au moins un ping réussi `/api/sheets/connexion` dès que le proxy revient. Ne jamais modifier directement `meta.derniere_connexion_sheets` dans la base du poste : ce contournement serait détecté comme une incohérence et la licence signée reste la source de vérité.

---

## 9. Nettoyage de test avant livraison

```powershell
# Simulation puis suppression réelle (codes, pointages, événements et journaux associés)
npm run test:nettoyer
npm run test:nettoyer -- --confirmer
```

Puis supprimer le fichier `RHConnectAgent/agent-token.txt` de développement et vérifier :

```powershell
npm run code:gerer -- lister
Invoke-RestMethod http://127.0.0.1:8787/api/config/public  # mode_test: false
npm run build
npm run lint
```
