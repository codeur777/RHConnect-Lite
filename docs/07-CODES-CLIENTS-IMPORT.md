# Codes clients : génération, import et préconfiguration Google Sheet

## Principe

Les 500 codes clients ne sont **pas** écrits en dur dans l'application et ne sont **pas** servis au navigateur. Ils sont stockés côté serveur dans `server/data/registre.db` (table `clients`), qui est ignoré par Git.

Au premier lancement sur le poste, l'assistant demande le code client. Celui-ci est vérifié par `GET /api/licence?code=...` : le serveur retourne `404` si le code est inconnu, `403` s'il est suspendu/expiré, et une licence Ed25519 signée s'il est valide.

Le classeur Excel est donc une **source d'import administrateur** : il ne doit jamais être copié dans `dist/`, `public/` ou un chemin accessible par les postes.

## 1. Générer les 500 codes

```bash
npm run code:modele -- 500 2027-12-31
```

Le fichier `server/data/codes-a-importer.xlsx` contient 500 lignes `RHCL-2026-0001` à `RHCL-2026-0500`, avec une expiration et une préconfiguration Google Sheet de démonstration. Ouvrez-le dans Excel et remplacez les colonnes `spreadsheet_id`, `sheet_name` et `type_appareil` si nécessaire.

Colonnes acceptées (en-têtes insensibles à la casse) :

| Colonne | Rôle |
| --- | --- |
| `code` | Code client, 4 à 64 caractères majuscules, chiffres et tirets |
| `expire_le` | Date `AAAA-MM-JJ` (ou valeur par défaut passée en argument) |
| `spreadsheet_id` | Lien complet Google Sheet ou identifiant brut |
| `sheet_name` | Nom de l'onglet, par exemple `Sheet1` |
| `type_appareil` | `mobile`, `pc` ou `pc-empreinte` |

## 2. Importer dans la base du serveur

```bash
npm run code:importer -- server/data/codes-a-importer.xlsx 2027-12-31
```

Le script accepte aussi un CSV :

```bash
npm run code:importer -- server/data/clients.csv 2027-12-31
```

Résultat attendu : `crees: 500`, `deja: 0`, `invalides: 0`, `config: 500`. Les codes déjà présents sont ignorés : l'import peut être relancé sans doublon.

Vérification rapide :

```bash
curl "http://localhost:8787/api/licence?code=RHCL-2026-0001"
curl "http://localhost:8787/api/config/client?code=RHCL-2026-0001"
```

Un code inconnu (`RHCL-2026-0501`) retourne `404`.

## 3. Saisie sur le poste

1. Ouvrir `/` puis « Paramètres / Administration ».
2. Saisir un code importé, par exemple `RHCL-2026-0001`.
3. Le serveur vérifie le code et signe la licence.
4. Si le code porte une préconfiguration, le lien du classeur, le nom de la feuille et le type d'appareil sont **préremplis automatiquement** via `/api/config/client`.
5. L'opérateur peut modifier ces champs : le **test d'écriture réel** au Google Sheet reste obligatoire avant de continuer.
6. Créer le compte Admin, le poste et les employés. La configuration est ensuite enregistrée dans la SQLite locale du poste.

Aucune modification du code n'est nécessaire pour changer de classeur ou de feuille : il suffit de modifier la ligne du code dans Excel, de réimporter, puis de configurer le poste.

## 4. Administration des codes

```bash
npm run code:gerer -- lister
npm run code:gerer -- RHCL-2026-0001 suspendre
npm run code:gerer -- RHCL-2026-0001 actif
npm run code:gerer -- RHCL-2026-0001 supprimer
```

Un code suspendu ou expiré est refusé par `/api/licence`. La réutilisation d'un même code sur plusieurs postes est possible mais déconseillée : un code par poste facilite le suivi, la suspension et l'audit.

## Sécurité

- Ne jamais versionner `server/data/`, `registre.db`, `licence-private.pem` ni `google-service-account.json`.
- Ne jamais déposer `codes-a-importer.xlsx` dans `public/` ou `dist/`.
- La charge de licence signée contient le code, le statut et l'expiration ; elle ne contient pas les informations Google Sheet.
- Le préremplissage est une lecture non secrète : il ne remplace pas le test d'écriture.
