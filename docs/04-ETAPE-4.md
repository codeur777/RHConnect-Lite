> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Depuis la refonte biométrie, l'enrôlement se fait **uniquement côté Admin** (liste des employés), sans code d'activation et sans capteur biométrique de l'appareil (WebAuthn). Les passages ci-dessous décrivant un enrôlement au pointage sont conservés comme historique ; le comportement actuel est décrit dans [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).

# Étape 4 — Pointage et biométrie locale (4 boutons + ⚙️)

**Statut** : implémentée et validée le 26 novembre 2026.
**Périmètre** : uniquement `RHConnect Lite/`. Aucune modification de `presence-test` ni de `presence-saas`.

---

## 1. Ce qui a été livré

| Brique | Fichier | Rôle |
|---|---|---|
| Actions flottantes | `src/components/pointage/FloatingActions.tsx` | 🟢 Arrivée, ⏸️ Pause, ▶️ Reprise, 🏁 Départ + ⚙️ |
| Gate Admin | `src/components/pointage/ParametresGate.tsx` | e-mail + mot de passe de l'Admin, vérifiés en local (5 échecs → 15 min) |
| Paramètres | `src/components/pointage/Parametres.tsx` | configuration du poste, agent d'empreinte, réinitialisation biométrique (sans code) |
| Écran de pointage | `src/pages/Pointage/Pointage.tsx` | badge, biométrie directe, vérification, 4 boutons (l'enrôlement est côté Admin) |
| Badge | `src/lib/badge.ts` | syntaxe stricte `RHCL:<jeton>`, vérification par hash SHA-256 ; plus de code d'activation |
| Pointages | `src/lib/pointages.ts` | `pointages` + `sync_queue` + compteur anti-triche + journal en une transaction |
| Anti-triche | `src/lib/licence.ts` (`verifierAntiTriche`) | signature Ed25519, `date_max_vue`, `heure_serveur_sync`, tolérance 5 min, refus à 50 non-synchronisés |
| Biométrie | `src/lib/biometrie.ts` | enrôlement atomique, chiffrement, comparaison 1:N, réinitialisation |
| Clé locale | `src/lib/cleBiometrie.ts` | AES-GCM 256 **non extractible** dans IndexedDB `rhcl-biometrie` |
| Utilitaires | `src/lib/crypto.ts` | base64url, SHA-256, jeton 32 octets (le code à 6 chiffres a été retiré) |
| Visage | `src/lib/visage.ts` | face-api.js local, 3 poses, vivacité par landmarks, 3 descripteurs 128-D |
| Empreinte | `src/lib/empreinte.ts` | pont loopback vers l'agent Windows |
| Scan QR | `src/lib/qrScan.ts` | `BarcodeDetector` natif |
| Agent Windows | `RHConnectAgent/` | service local, SDK fabricant injectable, simulation DEV uniquement |
| Modèles | `public/models/face-api/` | 7 fichiers (3 manifests + 4 shards), servis localement |
| Service worker | `public/sw.js` | cache v3 incluant les modèles face-api |

---

## 2. Flux complet d'un pointage

1. **Identité** : l'employé connecté voit son badge résolu automatiquement depuis `badges.payload_qr`.
   Un Admin peut scanner le QR du badge. `verifierBadge()` compare l'empreinte SHA-256 du jeton au
   hash stocké ; la charge QR n'est jamais acceptée telle quelle. Aucune chaîne n'est saisie à la main.
2. **Contrôle anti-triche** avant chaque validation : horloge locale ≥ heure serveur connue − 5 min,
   moins de 50 pointages en attente.
3. **Modalités réelles** : les modèles visage/empreinte sont lus dans `biometries` pour les
   pointages biométriques. Le pointage badge, lui, ne dépend pas des biométries : il exige une capture
   photo et une validation Admin.
4. **Scan badge** : le premier clic sur « Scanner le badge QR » ouvre directement la caméra. Après
   identification, la capture photo est obligatoire et le pointage reste `methode = badge`,
   `statut_validation = a_valider`.
5. **Vérification biométrique** (hors badge) : visage (descripteur 128-D comparé aux références, seuil
   0.48) ou empreinte (comparaison 1:1 dans l'agent). Un refus est journalisé (`biometrie_refus`). Un
   dernier contrôle dans `enregistrerPointage()` exige la modalité réellement enregistrée avant toute
   écriture.
6. **Écriture** : une transaction SQLite insère la ligne `pointages`, la ligne `sync_queue`,
   incrémente `compteur_non_sync` et écrit dans `journal`. L'identité est au format
   `matricule — prénom nom — poste`. La ligne contient `date_max_vue` et reste `en_attente`
   jusqu'à la synchronisation (étape 5).

---

## 3. Biométrie faciale

- Modèles chargés depuis `/models/face-api` (aucun appel réseau externe à l'usage).
- Guidage en trois poses : face caméra, tête à gauche, tête à droite.
- L'angle de tête est estimé à partir des landmarks 68 points (nez / yeux) ; l'enrôlement exige
  une amplitude d'angle ≥ 0.2 et échoue si les poses sont trop proches : une photo ne peut pas
  satisfaire la consigne.
- **3 à 5 descripteurs 128-D** sont conservés. Aucun pixel, cadre ou fichier photo n'est écrit.
- Les descripteurs sont sérialisés puis chiffrés AES-GCM avec une clé non extractible stockée dans
  IndexedDB. La base SQLite ne contient que `modele_chiffre` et `iv`.

---

## 4. Biométrie empreinte (PC)

`RHConnectAgent/` :

- écoute sur `127.0.0.1:37841` uniquement ;
- `Origin` strict (`RHCL_ORIGINS`) + en-tête `X-RHCL-Token` (jeton généré au premier lancement) ;
- `POST /enroll` : 3 poses du même doigt, contrôle de similarité entre poses, renvoie les templates ;
- `POST /verify` : capture + comparaison 1:1, seuil 0.82 ;
- `GET /health` : identifiant du lecteur et mode (`sdk` ou `simulation`) ;
- aucun template ni image n'est persisté par l'agent ; le SDK fabricant est injecté par
  `RHCL_FINGERPRINT_SDK` et doit renvoyer des templates opaques ;
- `RHCL_ALLOW_SIMULATION=1` est réservé au développement et interdit en production.

Un changement de `lecteur_id` impose un ré-enrôlement : les templates d'un capteur ne sont pas
interchangeables.

---

## 5. Paramètres (⚙️)

Le ⚙️ est le seul accès aux paramètres du poste. Il affiche d'abord un gate e-mail/mot de passe
Admin (les identifiants sont vérifiés en local, aucun envoi réseau). Ensuite seulement :

- lecture de la configuration Sheets et du type d'appareil ;
- saisie de l'URL et du jeton de l'agent, avec test de santé ;
- liste des employés et réinitialisation biométrique : les modèles visage/empreinte sont supprimés ;
  le ré-enrôlement se fait ensuite depuis la liste des employés, avec le bouton
  « Enregistrer la biométrie ». Aucun code n'est généré ;
- export Excel et synchronisation Sheets sont explicitement annoncés pour l'étape 5.

---

## 6. Validation effectuée dans le navigateur

| Scénario | Résultat |
|---|---|
| Admin crée un poste `Production` et une employée `Claire Martin` | OK, badge QR remis, aucun code d'activation |
| Gate ⚙️ avec mauvais mot de passe | « 4 tentatives restantes », pas d'accès |
| Gate ⚙️ avec les bons identifiants Admin | Paramètres ouverts |
| Agent avec `Origin` inconnue | HTTP 403 |
| Agent `/enroll` + `/verify` en simulation | 3 templates, score ≈ 0.94, vérification acceptée |
| Employé sans biométrie, pointage visage/empreinte | Refusé, message invitant l'Admin à enrôler l'employé ; aucun pointage écrit |
| Employé avec ou sans biométrie, badge + photo | Pointage `badge` `a_valider`, ligne Sheet orange, validation Admin obligatoire |
| Enrôlement Admin visage ou empreinte | Modèle chiffré, `lecteur_id` enregistré, badge de modalité mis à jour |
| Les 4 boutons après vérification | 4 lignes `pointages`, 4 lignes `sync_queue`, `compteur_non_sync = 4` |
| Identité enregistrée | `RHCL-2026-XXXXXXXXXXXX — Claire Martin — Production` |
| Réinitialisation Admin | Modèles visage/empreinte supprimés ; ré-enrôlement possible depuis la liste des employés, sans code |
| Modèles face-api | 7 fichiers chargés, aucune erreur de tenseur |
| Visage synthétique : référence / intrus | distance 0 acceptée ; distance 8.598 refusée et journalisée |
| Charge des modèles face-api dans le navigateur | OK |

`npm run build` : OK. `npm run lint` : 0 erreur, 2 avertissements `react-refresh` hérités du template.

---

## 7. Limites restantes

- Caméra réelle indisponible dans cet environnement : le guidage 3 poses et la vivacité n'ont pas pu
  être validés avec un flux vidéo, seulement la charge des modèles et la comparaison des descripteurs.
- Aucun SDK de lecteur fabricant n'est fourni : l'agent a été validé en simulation, l'intégration
  matérielle réelle reste à faire chez le client.
- Le capteur biométrique de l'appareil (WebAuthn) n'est plus utilisé : le mobile se limite au visage
  et l'empreinte passe exclusivement par le lecteur USB via l'agent local.
- La synchronisation Google Sheets et l'export `.xlsx` restent à l'étape 5 : les pointages sont en
  file locale et le compteur anti-triche augmente jusqu'au seuil de 50.

---

## 8. Nettoyage

Après validation : base locale vidée via le worker (`vider`), `RHConnectAgent/agent-token.txt` supprimé
(un nouveau jeton sera généré au premier lancement), agent et serveur de développement arrêtés. Aucun
code d'activation ni entrée de registre ne reste à nettoyer.
