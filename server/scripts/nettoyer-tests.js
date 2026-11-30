/**
 * Supprime les codes et données de test du registre serveur.
 * Usage : npm run test:nettoyer -- --confirmer
 *
 * Ne touche jamais aux clés ni à la configuration des vrais clients.
 */

import { DatabaseSync } from "node:sqlite";
import { db, journaliser } from "../store.js";

const codes = ["RHCL-TEST-006", "RHCL-TEST-007"];

if (!process.argv.includes("--confirmer")) {
  console.log("Simulation. Ajouter --confirmer pour supprimer :", codes.join(", "));
  for (const code of codes) {
    const n = db.prepare("SELECT COUNT(*) AS n FROM pointages_recus WHERE code_client = ?").get(code).n;
    console.log(`  ${code} : ${n} pointage(s) serveur`);
  }
  process.exit(0);
}

let supprimes = 0;
db.exec("BEGIN");
try {
  for (const code of codes) {
    db.prepare("DELETE FROM pointages_recus WHERE code_client = ?").run(code);
    db.prepare("DELETE FROM evenements WHERE code_client = ?").run(code);
    supprimes += db.prepare("DELETE FROM clients WHERE code = ?").run(code).changes;
  }
  /* Les journaux de test sont identifiables par le préfixe du code ou le classeur factice. */
  const motifs = codes.map(() => "?").join(",");
  db.prepare(`DELETE FROM journal WHERE cible IN (${motifs}) OR cible LIKE '1RHCLTESTSHEET%'`).run(...codes);
  db.exec("COMMIT");
} catch (erreur) {
  db.exec("ROLLBACK");
  throw erreur;
}

journaliser("nettoyage_tests", "", `${supprimes} code(s) supprimé(s)`);
console.log(`${supprimes} code(s) de test supprimé(s), journaux associés nettoyés.`);
