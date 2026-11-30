-- RHConnect Lite — schéma D1 (Cloudflare).
--
-- Même modèle que le registre SQLite local : une seule API, plusieurs
-- installations. Le jeton en clair n'est jamais stocké, seulement son
-- empreinte SHA-256. Les clés des comptes de service restent chiffrées.

CREATE TABLE IF NOT EXISTS configuration (
  id                        INTEGER PRIMARY KEY CHECK (id = 1),
  spreadsheet_id            TEXT NOT NULL,
  sheet_name                TEXT NOT NULL,
  type_appareil             TEXT NOT NULL DEFAULT 'pc',
  derniere_connexion_sheets TEXT,
  cree_le                   TEXT NOT NULL,
  maj_le                    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS installations (
  id                        TEXT PRIMARY KEY,
  jeton_hash                TEXT NOT NULL UNIQUE,
  spreadsheet_id            TEXT NOT NULL,
  sheet_name                TEXT NOT NULL,
  type_appareil             TEXT NOT NULL DEFAULT 'pc',
  derniere_connexion_sheets TEXT,
  cree_le                   TEXT NOT NULL,
  maj_le                    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pointages_sync (
  id                TEXT PRIMARY KEY,
  horodatage        TEXT NOT NULL,
  poste             TEXT NOT NULL DEFAULT '',
  type              TEXT NOT NULL,
  methode           TEXT NOT NULL,
  identite          TEXT NOT NULL DEFAULT '',
  statut            TEXT NOT NULL DEFAULT '',
  synchronise_le    TEXT NOT NULL,
  sheet_ligne_id    TEXT,
  installation_hash TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_pointages_sync_date
  ON pointages_sync(horodatage DESC);

CREATE INDEX IF NOT EXISTS idx_pointages_sync_installation
  ON pointages_sync(installation_hash, horodatage DESC);

CREATE TABLE IF NOT EXISTS evenements_sync (
  id                TEXT PRIMARY KEY,
  type              TEXT NOT NULL,
  detected_at       TEXT NOT NULL,
  sheet_statut      TEXT NOT NULL DEFAULT 'en_attente',
  sync_le           TEXT,
  cree_le           TEXT NOT NULL,
  installation_hash TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_evenements_sync_installation
  ON evenements_sync(installation_hash, detected_at DESC);

-- Un compte de service Google par classeur : l'affectation est stable dans le
-- temps, même si on ajoute ensuite d'autres comptes au serveur.
CREATE TABLE IF NOT EXISTS affectations_comptes (
  spreadsheet_id TEXT PRIMARY KEY,
  fichier        TEXT NOT NULL,
  email          TEXT NOT NULL,
  cree_le        TEXT NOT NULL
);

-- Clés JSON des comptes de service, chiffrées en AES-256-GCM avec le secret
-- Worker CLE_CHIFFREMENT. Aucune clé en clair dans la base ni dans le dépôt.
CREATE TABLE IF NOT EXISTS comptes_service (
  fichier       TEXT PRIMARY KEY,
  nom           TEXT NOT NULL,
  email         TEXT NOT NULL,
  cle_chiffree  TEXT NOT NULL,
  cree_le       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal (
  id     TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  cible  TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  date   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_journal_date ON journal(date DESC);

-- Limiteur de débit partagé entre isolates : par installation, pas par IP.
CREATE TABLE IF NOT EXISTS tentatives (
  cle    TEXT PRIMARY KEY,
  debut  INTEGER NOT NULL,
  compte INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tentatives_debut ON tentatives(debut);
