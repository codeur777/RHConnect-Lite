/** Registre interne des codes clients (SQLite serveur, node:sqlite). */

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
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS clients (
    code            TEXT PRIMARY KEY,
    statut          TEXT NOT NULL CHECK (statut IN ('actif', 'suspendu', 'expire')),
    expire_le       TEXT NOT NULL,
    reactivation_le TEXT,
    derniere_connexion_sheets TEXT,
    spreadsheet_id  TEXT,
    sheet_name      TEXT,
    type_appareil   TEXT,
    cree_le         TEXT NOT NULL,
    maj_le          TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pointages_recus (
    id            TEXT PRIMARY KEY,
    code_client   TEXT NOT NULL REFERENCES clients(code),
    horodatage    TEXT NOT NULL,
    type          TEXT NOT NULL,
    methode       TEXT NOT NULL,
    identite      TEXT NOT NULL DEFAULT '',
    statut        TEXT NOT NULL DEFAULT '',
    synchronise_le TEXT NOT NULL,
    sheet_ligne_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pointages_recus_code
    ON pointages_recus(code_client, horodatage DESC);

  CREATE TABLE IF NOT EXISTS evenements (
    id          TEXT PRIMARY KEY,
    code_client TEXT NOT NULL REFERENCES clients(code),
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

/* Migration douce : un registre créé avant l'étape 5 n'a pas ces colonnes. */
const colonnesClients = new Set(
  db.prepare("PRAGMA table_info(clients)").all().map(ligne => ligne.name),
);
for (const colonne of [
  "reactivation_le",
  "derniere_connexion_sheets",
  "spreadsheet_id",
  "sheet_name",
  "type_appareil",
]) {
  if (!colonnesClients.has(colonne)) {
    db.exec(`ALTER TABLE clients ADD COLUMN ${colonne} TEXT`);
  }
}

/** Client actif : utilisé par les API de synchronisation et d'export. */
export function clientActif(code) {
  const client = trouverClient(code);
  if (!client || client.statut !== "actif") return null;
  if (new Date(client.expire_le).getTime() <= Date.now()) return null;
  return client;
}

const QUATORZE_JOURS_MS = 14 * 86_400_000;

/**
 * Un poste inactif depuis plus de 14 jours doit être réactivé côté plateforme
 * (changement de statut) avant de pouvoir écrire à nouveau dans son Sheet.
 */
export function clientPeutSynchroniser(client) {
  if (!client) return false;
  const derniere = client.derniere_connexion_sheets
    ? new Date(client.derniere_connexion_sheets).getTime()
    : 0;
  const reactivation = client.reactivation_le ? new Date(client.reactivation_le).getTime() : 0;
  if (!derniere) return true;
  if (Date.now() - derniere <= QUATORZE_JOURS_MS) return true;
  return reactivation >= derniere;
}

/** Marque la dernière connexion utile au proxy Sheets côté plateforme. */
export function marquerConnexionServeur(code) {
  const maintenant = new Date().toISOString();
  db.prepare("UPDATE clients SET derniere_connexion_sheets = ?, maj_le = ? WHERE code = ?").run(
    maintenant,
    maintenant,
    code,
  );
  return maintenant;
}

export function trouverClient(code) {
  return db
    .prepare(
      `SELECT code, statut, expire_le, reactivation_le, derniere_connexion_sheets,
              spreadsheet_id, sheet_name, type_appareil, cree_le, maj_le
         FROM clients WHERE code = ?`,
    )
    .get(code) ?? null;
}

/**
 * Enregistre le classeur validé pendant le wizard. `prouverConnexion` reste faux
 * en mode test local : sans écriture réelle, on ne peut pas dater une connexion.
 */
export function configurerClient(code, spreadsheetId, sheetName, typeAppareil, prouverConnexion = true) {
  const maintenant = new Date().toISOString();
  if (prouverConnexion) {
    db.prepare(
      `UPDATE clients
          SET spreadsheet_id = ?, sheet_name = ?, type_appareil = ?,
              derniere_connexion_sheets = ?, maj_le = ?
        WHERE code = ?`,
    ).run(spreadsheetId, sheetName, typeAppareil, maintenant, maintenant, code);
  } else {
    db.prepare(
      `UPDATE clients
          SET spreadsheet_id = ?, sheet_name = ?, type_appareil = ?, maj_le = ?
        WHERE code = ?`,
    ).run(spreadsheetId, sheetName, typeAppareil, maintenant, code);
  }
  journaliser("client_configure", code, `${spreadsheetId} · ${sheetName} · ${typeAppareil} · ${prouverConnexion}`);
  return trouverClient(code);
}

export function creerClient(code, expireLe) {
  const maintenant = new Date().toISOString();
  db.prepare(
    `INSERT INTO clients (code, statut, expire_le, reactivation_le, cree_le, maj_le)
     VALUES (?, 'actif', ?, NULL, ?, ?)`,
  ).run(code, expireLe, maintenant, maintenant);
  journaliser("client_cree", code, `expire_le=${expireLe}`);
  return trouverClient(code);
}

export function changerStatut(code, statut) {
  const precedents = trouverClient(code);
  const maintenant = new Date().toISOString();
  const reactivation =
    statut === "actif" && precedents?.statut !== "actif" ? maintenant : precedents?.reactivation_le || null;
  const resultat = db
    .prepare("UPDATE clients SET statut = ?, reactivation_le = ?, maj_le = ? WHERE code = ?")
    .run(statut, reactivation, maintenant, code);
  if (resultat.changes) journaliser("client_statut", code, `${statut}${reactivation ? " · reactivation" : ""}`);
  return trouverClient(code);
}

export function listerClients() {
  return db
    .prepare(
      `SELECT code, statut, expire_le, reactivation_le, derniere_connexion_sheets,
              spreadsheet_id, sheet_name, type_appareil, cree_le, maj_le
         FROM clients ORDER BY cree_le DESC`,
    )
    .all();
}

/** IDs déjà écrits dans le Sheet : la déduplication est faite côté serveur. */
export function idsDejaSynchronises(ids) {
  if (!ids.length) return [];
  const requete = db.prepare(`SELECT id FROM pointages_recus WHERE id IN (${ids.map(() => "?").join(",")})`);
  return new Set(requete.all(...ids).map(ligne => ligne.id));
}

/** Enregistre les lignes effectivement écrites dans le Sheet, en une transaction. */
export function enregistrerPointagesRecus(code, lignes) {
  const insertion = db.prepare(`
    INSERT OR IGNORE INTO pointages_recus
      (id, code_client, horodatage, type, methode, identite, statut, synchronise_le, sheet_ligne_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const evenement = db.prepare(`
    INSERT OR IGNORE INTO evenements (id, code_client, type, detected_at, sheet_statut, sync_le, cree_le)
    VALUES (?, ?, ?, ?, 'synchronise', ?, ?)
  `);
  const maintenant = new Date().toISOString();

  db.exec("BEGIN");
  try {
    let ecrit = 0;
    for (const ligne of lignes) {
      const resultat = insertion.run(
        ligne.id,
        code,
        ligne.horodatage,
        ligne.type,
        ligne.methode,
        ligne.identite,
        ligne.statut || "present",
        maintenant,
        ligne.sheet_ligne_id || null,
      );
      if (resultat.changes) ecrit += 1;
      evenement.run(ligne.id, code, ligne.type, ligne.horodatage, maintenant, maintenant);
    }
    db.exec("COMMIT");
    return ecrit;
  } catch (erreur) {
    db.exec("ROLLBACK");
    throw erreur;
  }
}

/** Lignes déjà synchronisées, au format A:H du classeur. */
export function listerPointagesRecus(code, limite = 5000) {
  return db
    .prepare(
      `SELECT horodatage AS "Horodatage", code_client AS "Code client", type AS "Type",
              methode AS "Méthode", identite AS "Identité", statut AS "Statut",
              id AS "ID", synchronise_le AS "Synchronisé le"
         FROM pointages_recus
        WHERE code_client = ?
        ORDER BY horodatage DESC
        LIMIT ?`,
    )
    .all(code, limite);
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
