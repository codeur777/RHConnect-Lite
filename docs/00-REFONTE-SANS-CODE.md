# Refonte sans code client — référence actuelle

Ce document remplace les sections des documents historiques qui décrivaient le
code client, la licence Ed25519, le registre `clients` et les endpoints
`/api/licence` ou `/api/config/client`. Ces éléments sont **supprimés**.

## Nouveau parcours

1. `/` est accessible sans session.
2. Si le poste n'est pas configuré, `/configurer` ouvre directement l'assistant :
   - **Étape 1 — Google Sheet** : lien ou identifiant, nom de l'onglet, type d'appareil ;
   - **Étape 2 — Compte Admin** : nom, prénom, e-mail et mot de passe.
3. Le bouton « Paramètres / Administration » demande l'e-mail et le mot de passe Admin.

Aucun code n'est saisi, vérifié, stocké ou transmis. Il n'y a plus de blocage
« licence », plus de réactivation par code et plus de préconfiguration par code.

## API (code-free)

| Endpoint | Rôle |
|---|---|
| `GET /api/sante` | santé du proxy |
| `GET /api/config/public` | compte de service, colonnes A:H et colonnes Synthèse |
| `POST /api/sheets/test` | test d'écriture réel puis suppression de la ligne d'essai ; enregistre le classeur cible |
| `GET /api/sheets/connexion` | ping sans écriture de ligne |
| `POST /api/pointages` | écriture des pointages en file, déduplication par ID |
| `GET /api/client/export` | lignes A:H déjà synchronisées |

Les anciens endpoints `/api/licence`, `/api/licence/cle-publique` et
`/api/config/client` répondent maintenant `404`.

## Google Sheets

Le journal reste en 8 colonnes A:H :

`Horodatage | Poste | Type | Méthode | Identité | Statut | ID | Synchronisé le`

La colonne B n'est plus `Code client` mais `Poste`. L'onglet `Synthèse` garde
ses 16 colonnes avec heures, méthodes, retards et case rouge.

La clé JSON du compte de service reste côté serveur dans
`server/data/google-service-account.json` (ou `GOOGLE_SERVICE_ACCOUNT_KEY`).
Le navigateur ne reçoit jamais cette clé.

## Badges QR

La charge normale est `RHCL:<jeton>`. Le jeton aléatoire reste stocké uniquement
sous forme d'empreinte SHA-256. Les anciens badges `RHCL:<code>:<jeton>` sont
encore acceptés, mais le segment `code` est ignoré : aucune comparaison n'est
faite avec un identifiant client.

## Contrôles locaux conservés

Ils sont lus dans la table SQLite locale `meta` (plus de table `licence`) :

- `date_max_vue` / `heure_serveur_sync` : anti-recul d'horloge (tolérance 5 min) ;
- `compteur_non_sync` : refus au-delà de 50 pointages non synchronisés ;
- `derniere_connexion_sheets` : information de diagnostic.

La migration v6 du worker transfère ces valeurs depuis l'ancienne table
`licence` avant de supprimer celle-ci. Le registre serveur supprime les tables
`clients`, `pointages_recus` et `evenements` après avoir conservé le classeur
déjà validé et les lignes synchronisées dans les nouvelles tables code-free.

## Oracle

Voir `deploy/ORACLE.md` et `deploy/oracle/` pour le déploiement durable sur VM
Oracle Always Free : Node.js 22+, API systemd sur `127.0.0.1:8787`, Caddy HTTPS
avec COOP/COEP et anti-304, secrets hors dépôt, sauvegardes du SQLite serveur.
