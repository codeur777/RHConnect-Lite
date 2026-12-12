/**
 * Stockage serveur code-free (SQLite, node:sqlite).
 *
 * Une API peut servir plusieurs clients : chaque poste possède un jeton
 * d'installation généré localement et automatiquement. Le serveur ne stocke que
 * l'empreinte SHA-256 de ce jeton, associée au classeur Google Sheet choisi par
 * ce poste. Aucun code client n'est saisi, ni conservé.
 *
 * Les pointages sont dédupliqués par ID et filtrés par installation, afin
 * qu'un client ne voie jamais les données d'un autre.
 */

import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  chiffrerSecret,
  cleChiffrementValide,
  dechiffrerSecret,
  genererCleChiffrement,
} from "./chiffrement.js";

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "data");
mkdirSync(DOSSIER_DONNEES, { recursive: true });

/**
 * Clé de chiffrement de la configuration serveur.
 * `CLE_CHIFFREMENT` est prioritaire (déploiement) ; en développement local, une
 * clé est générée une seule fois dans `server/data/` (dossier ignoré par Git).
 */
const FICHIER_CLE = join(DOSSIER_DONNEES, "cle-chiffrement.txt");
const PREFIXE_CHIFFRE = "v1:";
let cleMemoire = null;

function cleChiffrement() {
  if (cleMemoire) return cleMemoire;
  const environnement = String(process.env.CLE_CHIFFREMENT || "").trim();
  if (environnement) {
    if (!cleChiffrementValide(environnement)) {
      throw new Error("CLE_CHIFFREMENT invalide : 32 octets base64 attendus.");
    }
    cleMemoire = environnement;
    return cleMemoire;
  }
  if (existsSync(FICHIER_CLE)) {
    const lue = readFileSync(FICHIER_CLE, "utf8").trim();
    if (cleChiffrementValide(lue)) {
      cleMemoire = lue;
      return cleMemoire;
    }
  }
  const generee = genererCleChiffrement();
  writeFileSync(FICHIER_CLE, `${generee}\n`, { mode: 0o600 });
  cleMemoire = generee;
  return cleMemoire;
}

function estChiffre(valeur) {
  return typeof valeur === "string" && valeur.startsWith(PREFIXE_CHIFFRE);
}

/** Chiffre une valeur de configuration avant son écriture dans la base. */
function protegerConfiguration(valeur) {
  if (estChiffre(valeur)) return valeur;
  return chiffrerSecret(cleChiffrement(), String(valeur));
}

/** Déchiffre une valeur ; les anciennes lignes en clair restent lisibles. */
function revelerConfiguration(valeur, champ) {
  if (!estChiffre(valeur)) return valeur;
  try {
    return dechiffrerSecret(cleChiffrement(), valeur);
  } catch {
    throw new Error(`Configuration ${champ} illisible ou modifiée.`);
  }
}

export const db = new DatabaseSync(join(DOSSIER_DONNEES, "registre.db"));

db.exec(`
  PRAGMA journal_mode = WAL;

  /* Configuration historique mono-poste : conservée uniquement pour permettre
     à la première installation connue de récupérer son classeur existant. */
  CREATE TABLE IF NOT EXISTS configuration (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    spreadsheet_id TEXT NOT NULL,
    sheet_name     TEXT NOT NULL,
    type_appareil  TEXT NOT NULL DEFAULT 'pc',
    derniere_connexion_sheets TEXT,
    cree_le        TEXT NOT NULL,
    maj_le         TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS installations (
    id             TEXT PRIMARY KEY,
    jeton_hash     TEXT NOT NULL UNIQUE,
    spreadsheet_id TEXT NOT NULL,
    sheet_name     TEXT NOT NULL,
    type_appareil  TEXT NOT NULL DEFAULT 'pc',
    derniere_connexion_sheets TEXT,
    cree_le        TEXT NOT NULL,
    maj_le         TEXT NOT NULL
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

  CREATE TABLE IF NOT EXISTS evenements_sync (
    id                TEXT PRIMARY KEY,
    type              TEXT NOT NULL,
    detected_at       TEXT NOT NULL,
    sheet_statut      TEXT NOT NULL DEFAULT 'en_attente',
    sync_le           TEXT,
    cree_le           TEXT NOT NULL,
    installation_hash TEXT NOT NULL DEFAULT ''
  );

  /* Un compte de service Google par classeur : l'affectation est stable dans
     le temps, même si on ajoute ensuite d'autres comptes au serveur. */
  CREATE TABLE IF NOT EXISTS affectations_comptes (
    spreadsheet_id TEXT PRIMARY KEY,
    fichier        TEXT NOT NULL,
    email          TEXT NOT NULL,
    cree_le        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS journal (
    id     TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    cible  TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    date   TEXT NOT NULL
  );
`);

/** Ajoute les colonnes d'isolement aux bases déjà créées par la version précédente. */
function assurerColonne(table, colonne, definition) {
  const presentes = db.prepare(`PRAGMA table_info(${table})`).all().map(ligne => ligne.name);
  if (!presentes.includes(colonne)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${colonne} ${definition}`);
}
assurerColonne("pointages_sync", "installation_hash", "TEXT NOT NULL DEFAULT ''");
assurerColonne("pointages_sync", "site", "TEXT NOT NULL DEFAULT ''");
assurerColonne("evenements_sync", "installation_hash", "TEXT NOT NULL DEFAULT ''");
db.exec(
  `CREATE INDEX IF NOT EXISTS idx_pointages_sync_installation
     ON pointages_sync(installation_hash, horodatage DESC)`,
);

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

/** Format d'un jeton d'installation généré par le poste (base64url de 32 octets). */
export function jetonValide(jeton) {
  return typeof jeton === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(jeton);
}

export function hashJeton(jeton) {
  return createHash("sha256").update(jeton).digest("hex");
}

function lireConfiguration() {
  return (
    db
      .prepare(
        `SELECT spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets
           FROM configuration WHERE id = 1`,
      )
      .get() ?? null
  );
}

/** Installation associée au jeton envoyé par le poste, ou null. */
export function lireInstallationParJeton(jeton) {
  if (!jetonValide(jeton)) return null;
  const ligne =
    db
      .prepare(
        `SELECT id, jeton_hash, spreadsheet_id, sheet_name, type_appareil,
                derniere_connexion_sheets, cree_le, maj_le
           FROM installations WHERE jeton_hash = ?`,
      )
      .get(hashJeton(jeton)) ?? null;
  if (!ligne) return null;

  const installation = {
    ...ligne,
    spreadsheet_id: revelerConfiguration(ligne.spreadsheet_id, "de l'identifiant du classeur"),
    sheet_name: revelerConfiguration(ligne.sheet_name, "du nom de l'onglet"),
  };

  /* Les installations créées avant le chiffrement sont converties à la
     première lecture, sans changer leur classeur ni leurs pointages. */
  if (!estChiffre(ligne.spreadsheet_id) || !estChiffre(ligne.sheet_name)) {
    db.prepare("UPDATE installations SET spreadsheet_id = ?, sheet_name = ? WHERE id = ?").run(
      protegerConfiguration(installation.spreadsheet_id),
      protegerConfiguration(installation.sheet_name),
      ligne.id,
    );
  }
  return installation;
}

/**
 * Un poste déjà installé avant l'ajout du multi-client n'a pas encore de jeton.
 * S'il est le premier à se connecter et qu'aucune installation n'existe, il
 * récupère automatiquement le classeur historique. Aucune donnée n'est perdue.
 */
export function revendiquerConfigurationLegacee(jeton) {
  if (!jetonValide(jeton)) return null;
  const existante = lireInstallationParJeton(jeton);
  if (existante) return existante;
  const nombre = Number(db.prepare("SELECT COUNT(*) AS n FROM installations").get().n);
  if (nombre > 0) return null;
  const ancienne = lireConfiguration();
  if (!ancienne) return null;

  const maintenant = new Date().toISOString();
  const empreinte = hashJeton(jeton);
  const spreadsheetId = revelerConfiguration(
    ancienne.spreadsheet_id,
    "de l'identifiant du classeur historique",
  );
  const sheetName = revelerConfiguration(ancienne.sheet_name, "du nom de l'onglet historique");
  db.prepare(
    `INSERT INTO installations
       (id, jeton_hash, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    empreinte,
    protegerConfiguration(spreadsheetId),
    protegerConfiguration(sheetName),
    ancienne.type_appareil,
    ancienne.derniere_connexion_sheets || maintenant,
    maintenant,
    maintenant,
  );
  /* Les pointages antérieurs au multi-client n'ont pas d'installation : ils
     appartiennent au classeur historique, donc à la première installation qui
     le récupère. Sans cela, son export serait vide alors que le Sheet est plein. */
  db.prepare(`UPDATE pointages_sync SET installation_hash = ? WHERE installation_hash = ''`).run(empreinte);
  db.prepare(`UPDATE evenements_sync SET installation_hash = ? WHERE installation_hash = ''`).run(empreinte);
  journaliser(
    "installation_legacy_recuperee",
    spreadsheetId,
    `jeton=${empreinte.slice(0, 12)} · onglet=${sheetName}`,
  );
  return lireInstallationParJeton(jeton);
}

/** Enregistre (ou remplace) le classeur d'une installation après test réel. */
export function configurerInstallation(
  jeton,
  { spreadsheetId, sheetName, typeAppareil, prouverConnexion = true },
) {
  if (!jetonValide(jeton)) throw new Error("Jeton d'installation invalide.");
  const maintenant = new Date().toISOString();
  const empreinte = hashJeton(jeton);
  const connexion = prouverConnexion ? maintenant : null;

  db.prepare(
    `INSERT INTO installations
       (id, jeton_hash, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(jeton_hash) DO UPDATE SET
       spreadsheet_id = excluded.spreadsheet_id,
       sheet_name = excluded.sheet_name,
       type_appareil = excluded.type_appareil,
       derniere_connexion_sheets =
         COALESCE(excluded.derniere_connexion_sheets, installations.derniere_connexion_sheets),
       maj_le = excluded.maj_le`,
  ).run(
    randomUUID(),
    empreinte,
    protegerConfiguration(spreadsheetId),
    protegerConfiguration(sheetName),
    typeAppareil,
    connexion,
    maintenant,
    maintenant,
  );
  journaliser(
    "classeur_configure",
    spreadsheetId,
    `jeton=${empreinte.slice(0, 12)} · onglet=${sheetName} · appareil=${typeAppareil} · ecriture_prouvee=${prouverConnexion}`,
  );
  return lireInstallationParJeton(jeton);
}

/** Date de la dernière preuve de connexion Google Sheets pour cette installation. */
export function marquerConnexionInstallation(jetonHash) {
  const maintenant = new Date().toISOString();
  db.prepare(
    `UPDATE installations SET derniere_connexion_sheets = ?, maj_le = ? WHERE jeton_hash = ?`,
  ).run(maintenant, maintenant, jetonHash);
  return maintenant;
}

/** IDs déjà écrits pour cette installation uniquement. */
export function idsDejaSynchronises(ids, jetonHash) {
  if (!ids.length) return new Set();
  const requete = db.prepare(
    `SELECT id FROM pointages_sync
      WHERE installation_hash = ? AND id IN (${ids.map(() => "?").join(",")})`,
  );
  return new Set(requete.all(jetonHash, ...ids).map(ligne => ligne.id));
}

/** Enregistre les lignes effectivement écrites, rattachées à leur installation. */
export function enregistrerPointagesRecus(lignes, jetonHash) {
  const insertion = db.prepare(`
    INSERT OR IGNORE INTO pointages_sync
      (id, horodatage, poste, site, type, methode, identite, statut, synchronise_le,
       sheet_ligne_id, installation_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const evenement = db.prepare(`
    INSERT OR IGNORE INTO evenements_sync
      (id, type, detected_at, sheet_statut, sync_le, cree_le, installation_hash)
    VALUES (?, ?, ?, 'synchronise', ?, ?, ?)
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
        ligne.site || "",
        ligne.type,
        ligne.methode,
        ligne.identite,
        ligne.statut || "present",
        maintenant,
        ligne.sheet_ligne_id || null,
        jetonHash,
      );
      if (resultat.changes) {
        ecrit += 1;
        evenement.run(ligne.id, ligne.type, ligne.horodatage, maintenant, maintenant, jetonHash);
      }
    }
    db.exec("COMMIT");
    return ecrit;
  } catch (erreur) {
    db.exec("ROLLBACK");
    throw erreur;
  }
}

/**
 * Supprime du registre un pointage synchronisé de cette installation (rejet
 * Admin). La ligne Google Sheet est supprimée séparément par `traiterValidation`.
 */
export function supprimerPointageRecu(id, jetonHash) {
  db.prepare("DELETE FROM pointages_sync WHERE id = ? AND installation_hash = ?").run(id, jetonHash);
  db.prepare("DELETE FROM evenements_sync WHERE id = ? AND installation_hash = ?").run(
    id,
    jetonHash,
  );
}

/** Lignes A:I de cette installation seulement. */
export function listerPointagesRecus(jetonHash, limite = 5000) {
  return db
    .prepare(
      `SELECT horodatage AS "Horodatage", poste AS "Poste", type AS "Type",
              methode AS "Méthode", identite AS "Identité", statut AS "Statut",
              id AS "ID", synchronise_le AS "Synchronisé le", site AS "Site"
         FROM pointages_sync
        WHERE installation_hash = ?
        ORDER BY horodatage DESC
        LIMIT ?`,
    )
    .all(jetonHash, limite);
}

/** Compte de service déjà attribué à ce classeur, ou null. */
export function lireAffectationCompte(spreadsheetId) {
  return (
    db
      .prepare("SELECT spreadsheet_id, fichier, email, cree_le FROM affectations_comptes WHERE spreadsheet_id = ?")
      .get(spreadsheetId) ?? null
  );
}

/** Nombre de classeurs déjà confiés à chaque fichier de clé. */
export function compterAffectationsParFichier() {
  const lignes = db.prepare("SELECT fichier, COUNT(*) AS n FROM affectations_comptes GROUP BY fichier").all();
  return new Map(lignes.map(ligne => [ligne.fichier, Number(ligne.n)]));
}

/**
 * Attribue un compte de service à un classeur, une seule fois. Le choix est le
 * compte le moins utilisé ; l'affectation n'est jamais modifiée ensuite, pour
 * que le client n'ait pas à repartager son classeur lors de l'ajout d'un compte.
 */
export function attribuerCompte(spreadsheetId, comptes) {
  const existante = lireAffectationCompte(spreadsheetId);
  if (existante) return existante;
  if (!comptes.length) return null;

  const comptages = compterAffectationsParFichier();
  const choisi = comptes.reduce((meilleur, compte) =>
    (comptages.get(compte.fichier) || 0) < (comptages.get(meilleur.fichier) || 0) ? compte : meilleur,
  );

  db.prepare(
    `INSERT OR IGNORE INTO affectations_comptes (spreadsheet_id, fichier, email, cree_le)
     VALUES (?, ?, ?, ?)`,
  ).run(spreadsheetId, choisi.fichier, choisi.email, new Date().toISOString());
  journaliser(
    "compte_service_attribue",
    spreadsheetId,
    `${choisi.email} · fichier=${choisi.fichier}`,
  );
  return lireAffectationCompte(spreadsheetId);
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
