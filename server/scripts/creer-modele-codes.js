/**
 * Génère un modèle Excel de codes clients, prêt à être importé.
 *
 * Usage :
 *   npm run code:modele -- 500 2027-12-31
 *
 * Le fichier est écrit dans server/data/ (ignoré par Git). L'administrateur
 * peut modifier l'expiration, le classeur et la feuille dans Excel avant
 * d'importer avec `npm run code:importer`.
 */

import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import ExcelJS from "exceljs";

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const [nombreBrut, expirationBrute] = process.argv.slice(2);
const nombre = Math.min(5000, Math.max(1, Number(nombreBrut) || 500));
const expiration = /^\d{4}-\d{2}-\d{2}$/.test(expirationBrute || "") ? expirationBrute : "2027-12-31";

/* Classeur de démonstration : l'administrateur peut remplacer cette valeur dans Excel. */
const CLASSEUR_DEMO =
  "https://docs.google.com/spreadsheets/d/1PvikECLHjYX-Abh3PtE6zNSXaM-lyifLe7nEMjAVH8Y/edit?usp=sharing";
const FEUILLE_DEMO = "Sheet1";

mkdirSync(DOSSIER_DONNEES, { recursive: true });
const classeur = new ExcelJS.Workbook();
const feuille = classeur.addWorksheet("Codes");
feuille.addRow(["code", "expire_le", "spreadsheet_id", "sheet_name", "type_appareil"]);
feuille.getRow(1).font = { bold: true };
feuille.getRow(1).alignment = { vertical: "middle" };
for (let i = 1; i <= nombre; i += 1) {
  feuille.addRow([
    `RHCL-2026-${String(i).padStart(4, "0")}`,
    expiration,
    CLASSEUR_DEMO,
    FEUILLE_DEMO,
    "pc",
  ]);
}
feuille.columns = [
  { width: 20 },
  { width: 14 },
  { width: 78 },
  { width: 16 },
  { width: 16 },
];
feuille.views = [{ state: "frozen", ySplit: 1 }];

const chemin = join(DOSSIER_DONNEES, "codes-a-importer.xlsx");
await classeur.xlsx.writeFile(chemin);
console.log(`${nombre} codes générés dans ${chemin}`);
console.log("Modifiez les colonnes dans Excel, puis : npm run code:importer -- server/data/codes-a-importer.xlsx");
