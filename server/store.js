/**
 * Stockage serveur code-free (SQLite, node:sqlite).
 *
 * Une seule configuration Google Sheet par instance : elle est enregistrée
 * après un test d'écriture réel. Il n'existe ni code client, ni licence, ni
 * registre de clients. Les pointages reçus sont dédupliqués par ID.
 */

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "data");
mkdirSync(DOSSIER_DONNEES, { recursive: true });

export const db = new DatabaseSync(join(DOSSIER_DONNEES, "registre.db"));

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS configuration (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    spreadsheet_id TEXT NOT NULL,
    sheet_name     TEXT NOT NULL,
    type_appareil  TEXT NOT NULL DEFAULT 'pc',
    derniere_connexion_sheets TEXT,
    cree_le        TEXT NOT NULL,
    maj_le         TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pointages_sync (
    id             TEXT PRIMARY KEY,
    horodatage     TEXT NOT NULL,
    poste          TEXT NOT NULL DEFAULT '',
    type           TEXT NOT NULL,
    methode        TEXT NOT NULL,
    identite       TEXT NOT NULL DEFAULT '',
    statut         TEXT NOT NULL DEFAULT '',
    synchronise_le TEXT NOT NULL,
    sheet_ligne_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pointages_sync_date
    ON pointages_sync(horodatage DESC);

  CREATE TABLE IF NOT EXISTS evenements_sync (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    sheet_statut TEXT NOT NULL DEFAULT 'en_attente',
    sync_le     TEXT,
    cree_le     TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS journal (
    id     TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    cible  TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    date   TEXT NOT NULL
  );
`);

/**
 * Migration depuis l'ancien registre à codes : on conserve le classeur déjà
 * validé, sans jamais réintroduire le code dans les nouvelles tables.
 */
function migrerDepuisRegistreCode() {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(ligne => ligne.name);
  if (!tables.includes("clients")) return;

  const anciens = db
    .prepare(
      `SELECT spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets
         FROM clients
        WHERE spreadsheet_id IS NOT NULL AND spreadsheet_id <> ''
          AND sheet_name IS NOT NULL AND sheet_name <> ''
        ORDER BY maj_le DESC LIMIT 1`,
    )
    .get();

  if (anciens) {
    const maintenant = new Date().toISOString();
    db.prepare(
      `INSERT INTO configuration
         (id, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).run(
      anciens.spreadsheet_id,
      anciens.sheet_name,
      anciens.type_appareil || "pc",
      anciens.derniere_connexion_sheets || maintenant,
      maintenant,
      maintenant,
    );
  }

  if (tables.includes("pointages_recus")) {
    const lignes = db
      .prepare(
        `SELECT id, horodatage, type, methode, identite, statut, synchronise_le, sheet_ligne_id
           FROM pointages_recus`,
      )
      .all();
    const insertion = db.prepare(
      `INSERT OR IGNORE INTO pointages_sync
         (id, horodatage, poste, type, methode, identite, statut, synchronise_le, sheet_ligne_id)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)`,
    );
    for (const ligne of lignes) {
      insertion.run(
        ligne.id,
        ligne.horodatage,
        ligne.type,
        ligne.methode,
        ligne.identite,
        ligne.statut,
        ligne.synchronise_le,
        ligne.sheet_ligne_id,
      );
    }
  }

  /* Les anciennes tables à code sont supprimées après copie des données utiles. */
  for (const table of ["pointages_recus", "evenements", "clients"]) {
    db.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  journaliser("migration_sans_code", "", "ancien registre clients supprimé");
}

migrerDepuisRegistreCode();

/** Configuration Google Sheet active, sans aucun identifiant de client. */
export function lireConfiguration() {
  return (
    db
      .prepare(
        `SELECT spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le
           FROM configuration WHERE id = 1`,
      )
      .get() ?? null
  );
}

/** Enregistre le classeur après un test d'écriture réussi. */
export function configurerClasseur({ spreadsheetId, sheetName, typeAppareil, prouverConnexion = true }) {
  const maintenant = new Date().toISOString();
  const connexion = prouverConnexion ? maintenant : null;
  db.prepare(
    `INSERT INTO configuration
       (id, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       spreadsheet_id = excluded.spreadsheet_id,
       sheet_name = excluded.sheet_name,
       type_appareil = excluded.type_appareil,
       derniere_connexion_sheets = COALESCE(excluded.derniere_connexion_sheets, configuration.derniere_connexion_sheets),
       maj_le = excluded.maj_le`,
  ).run(spreadsheetId, sheetName, typeAppareil, connexion, maintenant, maintenant);
  journaliser(
    "classeur_configure",
    spreadsheetId,
    `onglet=${sheetName} · appareil=${typeAppareil} · ecriture_prouvee=${prouverConnexion}`,
  );
  return lireConfiguration();
}

/** Date de la dernière preuve de connexion au proxy Google Sheets. */
export function marquerConnexionServeur() {
  const maintenant = new Date().toISOString();
  db.prepare(
    `UPDATE configuration SET derniere_connexion_sheets = ?, maj_le = ? WHERE id = 1`,
  ).run(maintenant, maintenant);
  return maintenant;
}

/** IDs déjà écrits dans le Sheet : la déduplication est faite côté serveur. */
export function idsDejaSynchronises(ids) {
  if (!ids.length) return new Set();
  const requete = db.prepare(`SELECT id FROM pointages_sync WHERE id IN (${ids.map(() => "?").join(",")})`);
  return new Set(requete.all(...ids).map(ligne => ligne.id));
}

/** Enregistre les lignes effectivement écrites dans le Sheet, en transaction. */
export function enregistrerPointagesRecus(lignes) {
  const insertion = db.prepare(`
    INSERT OR IGNORE INTO pointages_sync
      (id, horodatage, poste, type, methode, identite, statut, synchronise_le, sheet_ligne_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const evenement = db.prepare(`
    INSERT OR IGNORE INTO evenements_sync (id, type, detected_at, sheet_statut, sync_le, cree_le)
    VALUES (?, ?, ?, 'synchronise', ?, ?)
  `);
  const maintenant = new Date().toISOString();

  db.exec("BEGIN");
  try {
    let ecrit = 0;
    for (const ligne of lignes) {
      const resultat = insertion.run(
        ligne.id,
        ligne.horodatage,
        ligne.poste || "",
        ligne.type,
        ligne.methode,
        ligne.identite,
        ligne.statut || "present",
        maintenant,
        ligne.sheet_ligne_id || null,
      );
      if (resultat.changes) ecrit += 1;
      evenement.run(ligne.id, ligne.type, ligne.horodatage, maintenant, maintenant);
    }
    db.exec("COMMIT");
    return ecrit;
  } catch (erreur) {
    db.exec("ROLLBACK");
    throw erreur;
  }
}

/** Lignes déjà synchronisées, au format A:H du classeur. */
export function listerPointagesRecus(limite = 5000) {
  return db
    .prepare(
      `SELECT horodatage AS "Horodatage", poste AS "Poste", type AS "Type",
              methode AS "Méthode", identite AS "Identité", statut AS "Statut",
              id AS "ID", synchronise_le AS "Synchronisé le"
         FROM pointages_sync
        ORDER BY horodatage DESC
        LIMIT ?`,
    )
    .all(limite);
}

export function journaliser(action, cible = "", detail = "") {
  db.prepare("INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)").run(
    randomUUID(),
    action,
    cible,
    detail,
    new Date().toISOString(),
  );
}
