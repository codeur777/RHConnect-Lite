/**
 * Import groupé de codes clients depuis un fichier Excel (.xlsx) ou CSV.
 *
 * Usage :
 *   npm run code:importer -- codes.xlsx
 *   npm run code:importer -- codes.csv 2027-12-31
 *
 * Le fichier reste chez l'administrateur : il n'est jamais servi au navigateur.
 * Les codes sont créés dans server/data/registre.db (table clients), puis la
 * licence Ed25519 est signée à la demande par /api/licence.
 *
 * Colonnes reconnues (en-têtes insensibles à la casse et aux accents) :
 *   code | expire_le | spreadsheet_id/lien sheet | sheet_name/feuille | type_appareil
 * Une date d'expiration par défaut peut être passée en second argument.
 */

import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import ExcelJS from "exceljs";
import { creerClient, configurerClient, trouverClient, journaliser } from "../store.js";

const FORMAT_CODE = /^[A-Z0-9][A-Z0-9-]{3,63}$/;
const FORMAT_DATE = /^\d{4}-\d{2}-\d{2}$/;

const [cheminBrut, expirationDefautBrute] = process.argv.slice(2);
if (!cheminBrut) {
  console.error("Usage : npm run code:importer -- fichier.xlsx [AAAA-MM-JJ]");
  process.exit(1);
}
if (!existsSync(cheminBrut)) {
  console.error(`Fichier introuvable : ${cheminBrut}`);
  process.exit(1);
}

function normaliser(valeur) {
  return String(valeur ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function lireCsv(texte) {
  const lignes = [];
  let champ = "";
  let ligne = [];
  let entreGuillemets = false;
  for (let i = 0; i < texte.length; i += 1) {
    const caractere = texte[i];
    if (caractere === '"') {
      if (entreGuillemets && texte[i + 1] === '"') {
        champ += '"';
        i += 1;
      } else {
        entreGuillemets = !entreGuillemets;
      }
    } else if (caractere === "," && !entreGuillemets) {
      ligne.push(champ.trim());
      champ = "";
    } else if ((caractere === "\n" || caractere === "\r") && !entreGuillemets) {
      if (caractere === "\r" && texte[i + 1] === "\n") i += 1;
      ligne.push(champ.trim());
      if (ligne.some(Boolean)) lignes.push(ligne);
      ligne = [];
      champ = "";
    } else {
      champ += caractere;
    }
  }
  ligne.push(champ.trim());
  if (ligne.some(Boolean)) lignes.push(ligne);
  return lignes;
}

async function lireLignes(chemin) {
  if (extname(chemin).toLowerCase() === ".csv") {
    return lireCsv(readFileSync(chemin, "utf8").replace(/^\uFEFF/, ""));
  }
  const classeur = new ExcelJS.Workbook();
  await classeur.xlsx.readFile(chemin);
  const feuille = classeur.worksheets[0];
  if (!feuille) throw new Error("Classeur Excel sans feuille.");
  const lignes = [];
  feuille.eachRow((ligne) => {
    const valeurs = (ligne.values || []).map(cellule => {
      if (cellule && typeof cellule === "object" && "text" in cellule) return cellule.text;
      if (cellule instanceof Date) return cellule.toISOString().slice(0, 10);
      return cellule ?? "";
    });
    if (valeurs.some(valeur => String(valeur).trim())) lignes.push(valeurs);
  });
  return lignes;
}

function colonnes(enTetes) {
  const index = {};
  enTetes.forEach((nom, position) => {
    const cle = normaliser(nom);
    if (["code", "code client", "client"].includes(cle)) index.code = position;
    if (["expire le", "expiration", "date expiration", "expire_le"].includes(cle)) index.expire = position;
    if (["spreadsheet id", "spreadsheet_id", "lien sheet", "lien", "url", "google sheet"].includes(cle)) index.sheet = position;
    if (["sheet name", "sheet_name", "feuille", "onglet", "nom de la feuille"].includes(cle)) index.onglet = position;
    if (["type appareil", "appareil", "type_appareil"].includes(cle)) index.appareil = position;
  });
  return index;
}

function identifiantClasseur(valeur) {
  const texte = String(valeur || "").trim();
  const depuisUrl = texte.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (depuisUrl) return depuisUrl[1];
  return /^[A-Za-z0-9_-]{10,150}$/.test(texte) ? texte : "";
}

function dateExpiration(valeur) {
  if (valeur instanceof Date && !Number.isNaN(valeur.getTime())) return valeur.toISOString().slice(0, 10);
  const texte = String(valeur || "").trim();
  if (FORMAT_DATE.test(texte)) return texte;
  return "";
}

const expirationParDefaut = expirationDefautBrute && FORMAT_DATE.test(expirationDefautBrute)
  ? expirationDefautBrute
  : new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

const lignes = await lireLignes(cheminBrut);
if (lignes.length < 2) {
  console.error("Le fichier doit contenir une ligne d'en-têtes et au moins une ligne de code.");
  process.exit(1);
}

const colonne = colonnes(lignes[0]);
if (colonne.code === undefined) {
  console.error("Colonne « code » introuvable. En-têtes attendus : code, expire_le, spreadsheet_id, sheet_name, type_appareil.");
  process.exit(1);
}

const resultat = { crees: 0, deja: 0, invalides: 0, config: 0 };
const vus = new Set();
const erreurs = [];

for (const [position, valeurs] of lignes.slice(1).entries()) {
  const numero = position + 2;
  const code = String(valeurs[colonne.code] ?? "").trim().toUpperCase();
  if (!FORMAT_CODE.test(code)) {
    resultat.invalides += 1;
    erreurs.push(`ligne ${numero} : code invalide « ${code} »`);
    continue;
  }
  if (vus.has(code) || trouverClient(code)) {
    resultat.deja += 1;
    erreurs.push(`ligne ${numero} : ${code} déjà présent (ignoré)`);
    continue;
  }
  vus.add(code);

  const expiration = dateExpiration(colonne.expire === undefined ? "" : valeurs[colonne.expire]) || expirationParDefaut;
  creerClient(code, new Date(`${expiration}T00:00:00.000Z`).toISOString());
  resultat.crees += 1;

  const spreadsheetId = identifiantClasseur(colonne.sheet === undefined ? "" : valeurs[colonne.sheet]);
  const sheetName = String(colonne.onglet === undefined ? "" : valeurs[colonne.onglet] ?? "").trim();
  const typeAppareil = String(colonne.appareil === undefined ? "" : valeurs[colonne.appareil] ?? "").trim();
  if (spreadsheetId && sheetName) {
    configurerClient(
      code,
      spreadsheetId,
      sheetName,
      ["mobile", "pc", "pc-empreinte"].includes(typeAppareil) ? typeAppareil : "pc",
      false,
    );
    resultat.config += 1;
  }
}

journaliser("codes_importes", cheminBrut, `${resultat.crees} créé(s) · ${resultat.deja} existant(s) · ${resultat.invalides} invalide(s)`);
console.table(resultat);
if (erreurs.length) console.log(erreurs.join("\n"));
console.log(`Expiration par défaut : ${expirationParDefaut}`);
