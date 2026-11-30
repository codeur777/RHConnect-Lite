/**
 * Cloudflare — export du registre SQLite local vers D1.
 *
 * Facultatif : conserve les installations, pointages et affectations déjà
 * présentes dans server/data/registre.db avant de basculer sur Cloudflare.
 * Le fichier produit ne contient aucun secret Google (les clés sont importées
 * séparément, chiffrées, par importer-comptes-service.mjs).
 *
 * Utilisation :
 *   npm run cloudflare:exporter-registre
 *   npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-registre.sql
 */

import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const racine = fileURLToPath(new URL("../..", import.meta.url));
const source = join(racine, "server", "data", "registre.db");
const sortie = join(racine, "worker", "import-registre.sql");

if (!existsSync(source)) {
  console.log(`Aucun registre local à migrer (${source} absent). Rien à faire.`);
  process.exit(0);
}

let DatabaseSync;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  console.error("node:sqlite est requis : utilisez Node.js 22 ou plus récent.");
  process.exit(1);
}

const db = new DatabaseSync(source);
const instructions = [];

function sql(valeur) {
  if (valeur === null || valeur === undefined) return "NULL";
  return `'${String(valeur).replace(/'/g, "''")}'`;
}

function tables() {
  return new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(ligne => ligne.name),
  );
}

function colonnes(table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(ligne => ligne.name));
}

const presentes = tables();

if (presentes.has("configuration")) {
  const lignes = db.prepare("SELECT * FROM configuration WHERE id = 1").all();
  for (const ligne of lignes) {
    instructions.push(
      `INSERT OR REPLACE INTO configuration ` +
        `(id, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le) VALUES (` +
        `1, ${sql(ligne.spreadsheet_id)}, ${sql(ligne.sheet_name)}, ${sql(ligne.type_appareil || "pc")}, ` +
        `${sql(ligne.derniere_connexion_sheets)}, ${sql(ligne.cree_le)}, ${sql(ligne.maj_le)});`,
    );
  }
}

if (presentes.has("installations")) {
  const lignes = db.prepare("SELECT * FROM installations").all();
  for (const ligne of lignes) {
    instructions.push(
      `INSERT OR REPLACE INTO installations ` +
        `(id, jeton_hash, spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets, cree_le, maj_le) VALUES (` +
        `${sql(ligne.id)}, ${sql(ligne.jeton_hash)}, ${sql(ligne.spreadsheet_id)}, ${sql(ligne.sheet_name)}, ` +
        `${sql(ligne.type_appareil || "pc")}, ${sql(ligne.derniere_connexion_sheets)}, ` +
        `${sql(ligne.cree_le)}, ${sql(ligne.maj_le)});`,
    );
  }
}

if (presentes.has("pointages_sync")) {
  const champs = colonnes("pointages_sync");
  const isolation = champs.has("installation_hash") ? "installation_hash" : "'' AS installation_hash";
  const lignes = db
    .prepare(
      `SELECT id, horodatage, poste, type, methode, identite, statut, synchronise_le, ` +
        `sheet_ligne_id, ${isolation} FROM pointages_sync`,
    )
    .all();
  for (const ligne of lignes) {
    instructions.push(
      `INSERT OR REPLACE INTO pointages_sync ` +
        `(id, horodatage, poste, type, methode, identite, statut, synchronise_le, sheet_ligne_id, installation_hash) VALUES (` +
        `${sql(ligne.id)}, ${sql(ligne.horodatage)}, ${sql(ligne.poste || "")}, ${sql(ligne.type)}, ` +
        `${sql(ligne.methode)}, ${sql(ligne.identite || "")}, ${sql(ligne.statut || "")}, ` +
        `${sql(ligne.synchronise_le)}, ${sql(ligne.sheet_ligne_id)}, ${sql(ligne.installation_hash || "")});`,
    );
  }
}

if (presentes.has("evenements_sync")) {
  const champs = colonnes("evenements_sync");
  const isolation = champs.has("installation_hash") ? "installation_hash" : "'' AS installation_hash";
  const lignes = db
    .prepare(
      `SELECT id, type, detected_at, sheet_statut, sync_le, cree_le, ${isolation} FROM evenements_sync`,
    )
    .all();
  for (const ligne of lignes) {
    instructions.push(
      `INSERT OR REPLACE INTO evenements_sync ` +
        `(id, type, detected_at, sheet_statut, sync_le, cree_le, installation_hash) VALUES (` +
        `${sql(ligne.id)}, ${sql(ligne.type)}, ${sql(ligne.detected_at)}, ${sql(ligne.sheet_statut || "en_attente")}, ` +
        `${sql(ligne.sync_le)}, ${sql(ligne.cree_le)}, ${sql(ligne.installation_hash || "")});`,
    );
  }
}

if (presentes.has("affectations_comptes")) {
  const lignes = db.prepare("SELECT * FROM affectations_comptes").all();
  for (const ligne of lignes) {
    /* Le registre Node stockait le chemin complet ; D1 ne garde que le nom du
       fichier, identique à la clé importée par importer-comptes-service.mjs. */
    const fichier = basename(String(ligne.fichier || ""));
    instructions.push(
      `INSERT OR REPLACE INTO affectations_comptes (spreadsheet_id, fichier, email, cree_le) VALUES (` +
        `${sql(ligne.spreadsheet_id)}, ${sql(fichier)}, ${sql(ligne.email)}, ${sql(ligne.cree_le)});`,
    );
  }
}

if (presentes.has("journal")) {
  const lignes = db.prepare("SELECT * FROM journal ORDER BY date DESC LIMIT 5000").all();
  for (const ligne of lignes) {
    instructions.push(
      `INSERT OR REPLACE INTO journal (id, action, cible, detail, date) VALUES (` +
        `${sql(ligne.id)}, ${sql(ligne.action)}, ${sql(ligne.cible || "")}, ${sql(ligne.detail || "")}, ${sql(ligne.date)});`,
    );
  }
}

if (!instructions.length) {
  console.log("Le registre local est vide : aucun SQL à produire.");
  process.exit(0);
}

writeFileSync(sortie, `${instructions.join("\n")}\n`, "utf8");
console.log(`${instructions.length} instruction(s) écrite(s) dans worker/import-registre.sql.`);
console.log("Importez-les dans D1 :");
console.log("  npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-registre.sql");
console.log(
  "\nRappel : importez d'abord les clés de comptes de service si des affectations existent.",
);
