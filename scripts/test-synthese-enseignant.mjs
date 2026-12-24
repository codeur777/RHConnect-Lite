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
  COLONNES_SYNTHESE_ENSEIGNANT,
  appliquerPointageEnseignant,
  comparerPointagesChronologiquement,
  creerEtatSyntheseEnseignant,
  pointagesDepuisJournal,
  regrouperLignesEnseignantParBloc,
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
  regrouperLignesEnseignantParBloc(etat);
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
assert.equal(apresValidation[0].idArrivee, POINTAGES[0].id, "signature interne d'arrivée conservée");
assert.equal(apresValidation[0].idDepart, "", "départ à valider exclu");
assert.equal(apresValidation.every(ligne => ligne.valeurs.length === 10), true, "aucune colonne K:N écrite");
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

/* Structure A:J : l'ID et l'horodatage restent internes, jamais écrits dans la feuille. */
assert.equal(COLONNES_SYNTHESE_ENSEIGNANT.length, 10, "10 colonnes A:J attendues");
assert.deepEqual(
  COLONNES_SYNTHESE_ENSEIGNANT,
  ["Date", "Matricule", "Employé", "Département", "Site", "Arrivée", "Départ", "Total heures (ligne)", "Total heures journée", "Méthodes"],
  "en-tête de la Synthèse Enseignant sans ID ni horodatage",
);
assert.equal(
  attendu.every(ligne => ligne.valeurs.length === 10 && ligne.tsArrivee && ligne.tsDepart),
  true,
  "signature gardée en mémoire pour la logique, absente des valeurs exportées",
);

/* Non-régression : le masque `fields` de Google Sheets expose `sheets.merges`,
   pas `sheets.mergedCells` (400 INVALID_ARGUMENT qui bloquait toute reconstruction). */
for (const fichier of ["../server/sheets.js", "../worker/sheets.js"]) {
  const source = readFileSync(new URL(fichier, import.meta.url), "utf8");
  assert.equal(source.includes("COLONNE_SIGNATURE_ENSEIGNANT"), false, `${fichier} ne doit plus masquer K:N`);
  assert.equal(source.split("hiddenByUser").length - 1, 2, `${fichier} ne doit masquer que J:M dans le journal, aucune colonne dans la synthèse`);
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
    source.includes("startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: COLONNES_SYNTHESE_ENSEIGNANT.length"),
    true,
    `${fichier} doit limiter le filtre à la ligne d'en-tête pour autoriser les fusions`,
  );
}
console.log("masque de lecture des fusions et filtre Google Sheets OK");

/* Cas multi-utilisateurs entrelacés le même jour : A, B, A, B.
   Chaque employé doit rester dans UN seul bloc contigu (fusion A:E et I),
   avec une seule ligne de total journée, quel que soit l'ordre de synchro. */
const MAT_A = "RHCL-2026-AAAA00000001";
const MAT_B = "RHCL-2026-BBBB00000002";
const DONNEES_A = { matricule: MAT_A, employe: "alice a", identite: `${MAT_A} — alice a — Enseignant` };
const DONNEES_B = { matricule: MAT_B, employe: "bob b", identite: `${MAT_B} — bob b — Enseignant` };
const ENTRELACES = [
  { ...DONNEES_A, date_local: "2026-12-24", heure_locale: "09:00", horodatage: "2026-12-24T09:00:00.000Z", id: "a1", type: "arrivee", methode: "visage", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_A, date_local: "2026-12-24", heure_locale: "09:30", horodatage: "2026-12-24T09:30:00.000Z", id: "a2", type: "depart", methode: "visage", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_B, date_local: "2026-12-24", heure_locale: "10:00", horodatage: "2026-12-24T10:00:00.000Z", id: "b1", type: "arrivee", methode: "visage", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_B, date_local: "2026-12-24", heure_locale: "10:20", horodatage: "2026-12-24T10:20:00.000Z", id: "b2", type: "depart", methode: "visage", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_A, date_local: "2026-12-24", heure_locale: "11:00", horodatage: "2026-12-24T11:00:00.000Z", id: "a3", type: "arrivee", methode: "badge", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_A, date_local: "2026-12-24", heure_locale: "11:40", horodatage: "2026-12-24T11:40:00.000Z", id: "a4", type: "depart", methode: "badge", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_B, date_local: "2026-12-24", heure_locale: "12:00", horodatage: "2026-12-24T12:00:00.000Z", id: "b3", type: "arrivee", methode: "badge", poste: "Enseignant", site: "Lomé togo" },
  { ...DONNEES_B, date_local: "2026-12-24", heure_locale: "12:50", horodatage: "2026-12-24T12:50:00.000Z", id: "b4", type: "depart", methode: "badge", poste: "Enseignant", site: "Lomé togo" },
];

function ligneJournalFlexible(p) {
  const ligne = Array.from({ length: COLONNES.length }, () => "");
  ligne[0] = p.horodatage;
  ligne[1] = p.poste;
  ligne[2] = p.type;
  ligne[3] = p.methode;
  ligne[4] = p.identite;
  ligne[5] = p.type === "arrivee" ? "present" : "absent";
  ligne[6] = p.id;
  ligne[7] = p.horodatage;
  ligne[8] = p.site;
  ligne[9] = "flexible";
  ligne[10] = "";
  ligne[11] = p.date_local;
  ligne[12] = p.heure_locale;
  return ligne;
}

const journalEntrelace = ENTRELACES.map(ligneJournalFlexible);
const attenduEntrelace = reconstruire(journalEntrelace);
assert.deepEqual(
  attenduEntrelace.map(ligne => ligne.valeurs.slice(0, 9)),
  [
    ["2026-12-24", MAT_A, "alice a", "Enseignant", "Lomé togo", "09:00", "09:30", "00:30", "01:10"],
    ["", "", "", "", "", "11:00", "11:40", "00:40", ""],
    ["2026-12-24", MAT_B, "bob b", "Enseignant", "Lomé togo", "10:00", "10:20", "00:20", "01:10"],
    ["", "", "", "", "", "12:00", "12:50", "00:50", ""],
  ],
  "blocs A et B contigus avec un total journée unique par bloc",
);
assert.deepEqual(
  attenduEntrelace.map(ligne => ligne.cleJour),
  [`2026-12-24|${MAT_A}`, `2026-12-24|${MAT_A}`, `2026-12-24|${MAT_B}`, `2026-12-24|${MAT_B}`],
  "aucune coupure de bloc entre les paires d'un même employé",
);

/* Fusions attendues : A:E (colonnes 0..4) et I (colonne 8) sur r2-r3 et r4-r5. */
const plagesFusionnees = lignes => {
  const groupes = new Map();
  lignes.forEach((ligne, index) => {
    if (!groupes.has(ligne.cleJour)) groupes.set(ligne.cleJour, []);
    groupes.get(ligne.cleJour).push(index + 2);
  });
  const plages = [];
  for (const numeros of groupes.values()) {
    if (numeros.length < 2 || !numeros.every((n, i) => i === 0 || n === numeros[i - 1] + 1)) continue;
    for (const col of [0, 1, 2, 3, 4, 8]) plages.push(`col${col}:r${numeros[0]}-${numeros[numeros.length - 1]}`);
  }
  return plages.sort();
};
assert.deepEqual(
  plagesFusionnees(attenduEntrelace),
  ["col0:r2-3", "col0:r4-5", "col1:r2-3", "col1:r4-5", "col2:r2-3", "col2:r4-5", "col3:r2-3", "col3:r4-5", "col4:r2-3", "col4:r4-5", "col8:r2-3", "col8:r4-5"],
  "12 fusions verticales attendues (2 blocs × 6 colonnes)",
);

/* Invariance par permutation : 200 mélanges déterministes + ordre inversé. */
let graine = 20261224;
const aleatoire = () => {
  graine = (graine * 1664525 + 1013904223) >>> 0;
  return graine / 4294967296;
};
for (const ordre of [journalEntrelace.slice().reverse(), ...Array.from({ length: 200 }, () => {
  const copie = [...journalEntrelace];
  for (let i = copie.length - 1; i > 0; i--) {
    const j = Math.floor(aleatoire() * (i + 1));
    [copie[i], copie[j]] = [copie[j], copie[i]];
  }
  return copie;
})]) {
  assert.deepEqual(
    reconstruire(ordre).map(ligne => ligne.valeurs),
    attenduEntrelace.map(ligne => ligne.valeurs),
    "l'ordre de synchronisation ne doit jamais scinder un bloc ni modifier les totaux",
  );
}
console.log("cas multi-utilisateurs entrelacés (A, B, A, B) : 201 ordres vérifiés, blocs/fusions/totaux OK");

/* Les deux miroirs (Worker + serveur Node) doivent regrouper les blocs. */
for (const fichier of ["../server/sheets.js", "../worker/sheets.js"]) {
  const source = readFileSync(new URL(fichier, import.meta.url), "utf8");
  assert.equal(
    source.includes("regrouperLignesEnseignantParBloc(etat)"),
    true,
    `${fichier} doit regrouper les lignes par bloc avant l'écriture`,
  );
}
console.log("regroupement actif dans les deux miroirs Google Sheets OK");
