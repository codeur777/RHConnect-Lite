/**
 * Test d'invariance par permutation de la Synthèse Enseignant :
 * quel que soit l'ordre des lignes du journal (synchronisation en désordre),
 * chaque pointage reste signé et apparié à sa propre ligne.
 *
 * Exécution : node scripts/test-synthese-enseignant.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COLONNES,
  appliquerPointageEnseignant,
  comparerPointagesChronologiquement,
  creerEtatSyntheseEnseignant,
  pointagesDepuisJournal,
} from "../server/sheets-core.js";

const MATRICULE = "RHCL-2026-609AE2C4A09E";
const IDENTITE = `${MATRICULE} — molah yaya — Enseignant`;
const BASE = {
  date_local: "2026-12-22",
  matricule: MATRICULE,
  employe: "molah yaya",
  poste: "Enseignant",
  site: "Lomé togo",
  methode: "badge",
  identite: IDENTITE,
  poste_mode: "flexible",
};

const POINTAGES = [
  { ...BASE, id: "f346d98c-b256-4615-a9bf-3f01e0bc922a", horodatage: "2026-12-22T11:25:33.000Z", heure_locale: "11:25", type: "arrivee" },
  { ...BASE, id: "1e96c879-5b86-40eb-84cf-dac2b48f502e", horodatage: "2026-12-22T11:26:05.000Z", heure_locale: "11:26", type: "depart" },
  { ...BASE, id: "88d6fef6-5ca8-4f87-8d20-bd4ae9c275d1", horodatage: "2026-12-22T11:26:20.000Z", heure_locale: "11:26", type: "arrivee" },
  { ...BASE, id: "53e1c0eb-5256-47b6-ad8f-c350d9abb5db", horodatage: "2026-12-22T11:26:35.000Z", heure_locale: "11:26", type: "depart" },
  { ...BASE, id: "0ac6ccc4-a3b0-448e-a9fa-486da78ef0bf", horodatage: "2026-12-22T11:27:39.000Z", heure_locale: "11:27", type: "arrivee" },
  { ...BASE, id: "846a16fb-78fb-4fc6-b9a5-6013a06c4672", horodatage: "2026-12-22T11:32:51.000Z", heure_locale: "11:32", type: "depart" },
  { ...BASE, id: "4375edbc-62df-4bed-894e-b05f811d8c99", horodatage: "2026-12-22T11:34:25.000Z", heure_locale: "11:34", type: "arrivee" },
  { ...BASE, id: "75a5d25c-85ed-4bdc-aa74-c11df57a1879", horodatage: "2026-12-22T11:39:31.000Z", heure_locale: "11:39", type: "depart" },
];

/** Ligne A:M telle qu'écrite dans le journal du classeur. */
function ligneJournal(pointage, { validation = "" } = {}) {
  const ligne = Array.from({ length: COLONNES.length }, () => "");
  ligne[0] = pointage.horodatage;
  ligne[1] = pointage.poste;
  ligne[2] = pointage.type;
  ligne[3] = pointage.methode;
  ligne[4] = pointage.identite;
  ligne[5] = pointage.type === "arrivee" ? "present" : "depart";
  ligne[6] = pointage.id;
  ligne[7] = "2026-12-22T12:00:00.000Z";
  ligne[8] = pointage.site;
  ligne[9] = "flexible";
  ligne[10] = validation;
  ligne[11] = pointage.date_local;
  ligne[12] = pointage.heure_locale;
  return ligne;
}

/** Projection déterministe utilisée par ecrireSyntheseEnseignant. */
function reconstruire(lignesJournal, postesFlexibles = new Set(["Enseignant"])) {
  const pointages = pointagesDepuisJournal(lignesJournal, postesFlexibles);
  const etat = creerEtatSyntheseEnseignant([]);
  for (const pointage of pointages) appliquerPointageEnseignant(etat, pointage);
  return etat.lignes;
}

const attendu = reconstruire(POINTAGES.map(p => ligneJournal(p)));
assert.equal(attendu.length, 4, "4 paires arrivée/départ attendues");
assert.deepEqual(
  attendu.map(ligne => ligne.valeurs.slice(0, 10)),
  [
    ["2026-12-22", MATRICULE, "molah yaya", "Enseignant", "Lomé togo", "11:25", "11:26", "00:01", "00:11", "Arrivée : badge; Départ : badge"],
    ["", "", "", "", "", "11:26", "11:26", "00:00", "", "Arrivée : badge; Départ : badge"],
    ["", "", "", "", "", "11:27", "11:32", "00:05", "", "Arrivée : badge; Départ : badge"],
    ["", "", "", "", "", "11:34", "11:39", "00:05", "", "Arrivée : badge; Départ : badge"],
  ],
  "résultat chronologique de référence",
);

/** Génère toutes les permutations de n éléments (8! = 40320). */
function* permutations(liste) {
  if (liste.length <= 1) {
    yield liste;
    return;
  }
  for (let i = 0; i < liste.length; i++) {
    const reste = [...liste.slice(0, i), ...liste.slice(i + 1)];
    for (const suite of permutations(reste)) yield [liste[i], ...suite];
  }
}

const journalReference = POINTAGES.map(p => ligneJournal(p));
let verifiees = 0;
for (const ordre of permutations(journalReference)) {
  assert.deepEqual(
    reconstruire(ordre).map(ligne => ligne.valeurs),
    attendu.map(ligne => ligne.valeurs),
    `désaccord pour l'ordre du journal : ${ordre.map(l => String(l[0]).slice(11, 16)).join(",")}`,
  );
  verifiees++;
}
console.log(`${verifiees} permutations du journal vérifiées : signatures et paires identiques`);

/* Les pointages « à valider » (orange) restent hors synthèse jusqu'à validation. */
const avecAValider = POINTAGES.map(p => ligneJournal(p, { validation: p.id === POINTAGES[1].id ? "a_valider" : "" }));
const apresValidation = reconstruire(avecAValider);
assert.equal(apresValidation.length, 4, "le départ en attente reste présent");
assert.equal(apresValidation[0].valeurs[6], "Non-marqué", "la première arrivée reste ouverte");
assert.equal(apresValidation[0].valeurs[10], POINTAGES[0].id, "signature d'arrivée conservée");
assert.equal(apresValidation[0].valeurs[11], "", "départ à valider exclu");
console.log("exclusion des pointages à valider OK");

/* Réparation d'un bloc hérité corrompu (lignes non signées) + doublons de journal. */
const corrompues = [
  ["2026-12-22", MATRICULE, "molah yaya", "Enseignant", "Lomé togo", "Non-marqué", "11:26", "", "0:20", "Départ : badge"],
  ["", "", "", "", "", "11:26", "11:39", "0:13", "", "Arrivée : badge; Départ : badge"],
  ["", "", "", "", "", "11:25", "11:32", "0:07", "", "Arrivée : badge; Départ : badge"],
  ["", "", "", "", "", "11:34", "Non-marqué", "", "", "Arrivée : badge"],
  ["", "", "", "", "", "11:27", "", "", "", "Arrivée : badge"],
];
assert.notDeepEqual(
  creerEtatSyntheseEnseignant(corrompues.map((valeurs, index) => ({ numero: index + 2, valeurs }))).lignes.map(l => l.valeurs.slice(0, 9)),
  attendu.map(l => l.valeurs.slice(0, 9)),
  "le bloc hérité est bien corrompu",
);
assert.deepEqual(
  reconstruire([...journalReference, ...journalReference]).map(ligne => ligne.valeurs),
  attendu.map(ligne => ligne.valeurs),
  "réparation depuis le journal + déduplication des ID",
);
console.log("réparation du bloc corrompu et déduplication OK");

/* Date/heure locales préservées même si l'horodatage UTC diffère du fuseau local. */
const decale = POINTAGES.map((p, index) => ({
  ...p,
  horodatage: p.horodatage.replace("11:", "10:"),
  heure_locale: p.heure_locale === "11:25" ? "12:25" : p.heure_locale,
  date_local: index === 0 ? "2026-12-21" : p.date_local,
}));
const ligneDecalee = ligneJournal(decale[0]);
assert.deepEqual(
  pointagesDepuisJournal([ligneDecalee]).map(p => [p.date_local, p.heure_locale]),
  [["2026-12-21", "12:25"]],
  "date et heure locales conservées",
);
assert.equal(
  pointagesDepuisJournal(journalReference.slice().reverse()).every((p, i, liste) => i === 0 || comparerPointagesChronologiquement(liste[i - 1], p) <= 0),
  true,
  "tri chronologique exact",
);
console.log("préservation date/heure locales et tri chronologique OK");

/* Non-régression : le masque `fields` de Google Sheets expose `sheets.merges`,
   pas `sheets.mergedCells` (400 INVALID_ARGUMENT qui bloquait toute reconstruction). */
for (const fichier of ["../server/sheets.js", "../worker/sheets.js"]) {
  const source = readFileSync(new URL(fichier, import.meta.url), "utf8");
  assert.equal(
    source.includes("sheets.mergedCells"),
    false,
    `${fichier} ne doit pas demander sheets.mergedCells dans fields`,
  );
  assert.equal(
    source.includes("sheets.basicFilter,sheets.merges"),
    true,
    `${fichier} doit demander sheets.merges dans fields`,
  );
  assert.equal(
    source.includes("updateBasicFilter"),
    false,
    `${fichier} ne doit pas utiliser updateBasicFilter (inexistant dans batchUpdate)`,
  );
  assert.equal(
    source.includes("startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: COLONNE_SIGNATURE_ENSEIGNANT"),
    true,
    `${fichier} doit limiter le filtre à la ligne d'en-tête pour autoriser les fusions`,
  );
}
console.log("masque de lecture des fusions et filtre Google Sheets OK");
