/**
 * Proxy Google Sheets : toutes les écritures sont faites côté serveur avec un
 * compte de service. La clé JSON n'est jamais envoyée au navigateur.
 *
 * Deux onglets sont alimentés :
 *   - l'onglet configuré : journal A:H, une ligne par pointage (poste inclus) ;
 *   - l'onglet « Synthèse » : une ligne par employé et par jour, avec les heures,
 *     les différents retards, le total et les heures travaillées. Les colonnes
 *     en retard reçoivent un fond rouge.
 *
 * Mode de test local : RHCL_SHEETS_TEST=1 (jamais en production) n'écrit rien dans
 * Google. Il ne doit jamais être signalé comme « synchronisé » au navigateur.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { GoogleAuth } from "google-auth-library";
import { attribuerCompte, journaliser, lireAffectationCompte } from "./store.js";

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "data");
const DOSSIER_COMPTES = join(DOSSIER_DONNEES, "comptes-service");
const CLE_LEGACY = process.env.GOOGLE_SERVICE_ACCOUNT_KEY || join(DOSSIER_DONNEES, "google-service-account.json");
const PORTEE = "https://www.googleapis.com/auth/spreadsheets";
const API_SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export const COLONNES = [
  "Horodatage",
  "Poste",
  "Type",
  "Méthode",
  "Identité",
  "Statut",
  "ID",
  "Synchronisé le",
];

export const NOM_SYNTHESE = "Synthèse";

/** Structure demandée : 14 colonnes métier + matricule et méthodes conservées. */
export const COLONNES_SYNTHESE = [
  "Date",
  "Employé",
  "Département",
  "Arrivée",
  "Début Pause",
  "Fin Pause",
  "Départ",
  "Statut",
  "Retard Arrivée (min)",
  "Retard Pause (min)",
  "Pause Courte (min)",
  "Départ Anticipé (min)",
  "Total Retard (min)",
  "Heures travaillées",
  "Matricule",
  "Méthodes",
];

const INDEX_HEURE = { arrivee: 3, pause: 4, reprise: 5, depart: 6 };
const LIBELLES_TYPE = { arrivee: "Arrivée", pause: "Pause", reprise: "Reprise", depart: "Départ" };

/** Horaires de référence du poste (configurables côté pointage). */
const HORAIRE = {
  arrivee: 7 * 60 + 30,
  debutPause: 12 * 60,
  finPause: 14 * 60,
  depart: 17 * 60 + 30,
};
const DUREE_PAUSE = HORAIRE.finPause - HORAIRE.debutPause;

export function modeTestLocal() {
  return process.env.RHCL_SHEETS_TEST === "1";
}

function emailDeLaCle(chemin) {
  try {
    const email = JSON.parse(readFileSync(chemin, "utf8").replace(/^\uFEFF/, "")).client_email;
    return typeof email === "string" && email.includes("@") ? email : null;
  } catch {
    return null;
  }
}

/**
 * Toutes les clés de comptes de service présentes sur le serveur. La clé
 * historique `google-service-account.json` reste acceptée, sans doublon.
 */
export function listerComptesService() {
  const comptes = [];
  if (existsSync(DOSSIER_COMPTES)) {
    for (const nom of readdirSync(DOSSIER_COMPTES).sort()) {
      if (!nom.endsWith(".json")) continue;
      const chemin = join(DOSSIER_COMPTES, nom);
      const email = emailDeLaCle(chemin);
      if (email) comptes.push({ fichier: chemin, nom, email });
    }
  }
  if (existsSync(CLE_LEGACY)) {
    const email = emailDeLaCle(CLE_LEGACY);
    if (email && !comptes.some(compte => compte.email === email)) {
      comptes.push({ fichier: CLE_LEGACY, nom: "google-service-account.json", email });
    }
  }
  return comptes;
}

/** Identifiant Google Sheet valide : évite de créer des affectations parasites. */
function identifiantValide(spreadsheetId) {
  return typeof spreadsheetId === "string" && /^[A-Za-z0-9_-]{10,150}$/.test(spreadsheetId);
}

/** Adresse affichée avant qu'un classeur soit connu (information non secrète). */
export function compteServiceParDefaut() {
  if (modeTestLocal()) return "test-local";
  return listerComptesService()[0]?.email || "non_configure";
}

/** Adresse à partager en Éditeur pour CE classeur (information non secrète). */
export function compteServicePour(spreadsheetId) {
  if (modeTestLocal()) return "test-local";
  if (!identifiantValide(spreadsheetId)) return "non_configure";
  return attribuerCompte(spreadsheetId, listerComptesService())?.email || "non_configure";
}

const authentifications = new Map();

/** Client Google correspondant au compte de service attribué à ce classeur. */
async function obtenirClient(spreadsheetId) {
  const comptes = listerComptesService();
  let affectation = identifiantValide(spreadsheetId) ? lireAffectationCompte(spreadsheetId) : null;
  if (!affectation && identifiantValide(spreadsheetId)) {
    attribuerCompte(spreadsheetId, comptes);
    affectation = lireAffectationCompte(spreadsheetId);
  }
  if (!affectation) {
    throw new Error(
      "Aucun compte de service disponible : déposer les clés JSON dans server/data/comptes-service/ " +
        "(ou server/data/google-service-account.json).",
    );
  }
  const compte = comptes.find(element => element.fichier === affectation.fichier);
  if (!compte) {
    throw new Error(`La clé du compte de service ${affectation.email} est introuvable sur le serveur.`);
  }
  if (!authentifications.has(affectation.fichier)) {
    authentifications.set(
      affectation.fichier,
      new GoogleAuth({ keyFile: affectation.fichier, scopes: [PORTEE] }),
    );
  }
  return { client: await authentifications.get(affectation.fichier).getClient(), email: affectation.email };
}

/** Empêche l'interprétation des valeurs comme formules Google Sheets. */
export function sansFormule(valeur) {
  const texte = String(valeur ?? "");
  return /^[=+\-@]/.test(texte) ? `'${texte}` : texte;
}

function urlClasseur(id) {
  return `${API_SHEETS}/${encodeURIComponent(id)}`;
}

function urlOnglet(id, titre) {
  return `${urlClasseur(id)}/values/${encodeURIComponent(titre)}`;
}

async function obtenirOnglet(client, spreadsheetId, sheetName) {
  const reponse = await client.request({
    url: `${urlClasseur(spreadsheetId)}?fields=sheets.properties.sheetId,sheets.properties.title`,
    method: "GET",
  });
  const onglets = reponse.data?.sheets || [];
  const onglet = onglets.find(item => item.properties?.title === sheetName);
  if (!onglet) {
    throw new Error(`Onglet « ${sheetName} » introuvable dans le classeur.`);
  }
  return Number(onglet.properties.sheetId);
}

/**
 * Écrit puis supprime une ligne d'essai pour prouver que le classeur est
 * accessible en écriture avec le compte de service.
 */
export async function testerClasseur({ spreadsheetId, sheetName }) {
  if (!spreadsheetId || !sheetName) throw new Error("Identifiant du classeur et nom d'onglet requis.");

  if (modeTestLocal()) {
    journaliser("sheets_test_local", spreadsheetId, sheetName);
    return { ok: true, mode: "test-local", ligne_test: 1, compte_service: "test-local" };
  }

  const { client, email } = await obtenirClient(spreadsheetId);
  const sheetId = await obtenirOnglet(client, spreadsheetId, sheetName);

  const maintenant = new Date().toISOString();
  const ajout = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A:H:append`,
    method: "POST",
    params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    data: {
      values: [
        [
          sansFormule(maintenant),
          "INSTALLATION",
          "TEST",
          "installation",
          "Ligne d'essai RHConnect Lite",
          "a_supprimer",
          "TEST-INSTALLATION",
          sansFormule(maintenant),
        ],
      ],
    },
  });

  const range = ajout.data?.updates?.updatedRange || "";
  const correspondance = range.match(/!A(\d+)/);
  if (!correspondance) throw new Error("Impossible de localiser la ligne d'essai écrite.");
  const ligne = Number(correspondance[1]);

  await client.request({
    url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          deleteDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: ligne - 1, endIndex: ligne },
          },
        },
      ],
    },
  });

  journaliser("sheets_test_ok", spreadsheetId, `${sheetName} · ligne ${ligne} supprimée · ${email}`);
  return { ok: true, mode: "google", ligne_test: ligne, compte_service: email };
}

/** Clé de regroupement d'une ligne de synthèse : un employé, un jour. */
export function cleSynthese(pointage) {
  return `${pointage.date_local || ""}|${pointage.matricule || pointage.identite || ""}`;
}

function minutesHoraire(valeur) {
  const correspondance = /^(\d{1,2}):(\d{2})$/.exec(String(valeur ?? "").trim());
  if (!correspondance) return null;
  const heures = Number(correspondance[1]);
  const minutes = Number(correspondance[2]);
  if (heures > 23 || minutes > 59) return null;
  return heures * 60 + minutes;
}

function formatDuree(totalMinutes) {
  const valeur = Math.max(0, Math.round(totalMinutes));
  return `${String(Math.floor(valeur / 60)).padStart(2, "0")}:${String(valeur % 60).padStart(2, "0")}`;
}

/** Adapte une ligne de l'ancien onglet 11 colonnes à la nouvelle structure. */
function migrerLigneSynthese(valeurs) {
  const ligne = Array.from({ length: COLONNES_SYNTHESE.length }, (_, index) => valeurs[index] ?? "");
  const ancienFormat = valeurs.length <= 11 && String(valeurs[8] || "").includes(" : ");
  if (ancienFormat) {
    ligne[0] = valeurs[0] || "";
    ligne[1] = valeurs[2] || "";
    ligne[2] = valeurs[3] || "";
    ligne[3] = valeurs[4] || "";
    ligne[4] = valeurs[5] || "";
    ligne[5] = valeurs[6] || "";
    ligne[6] = valeurs[7] || "";
    ligne[8] = valeurs[9] || "";
    ligne[14] = valeurs[1] || "";
    ligne[15] = valeurs[8] || "";
  }
  return ligne;
}

/**
 * Construit ou met à jour une ligne de synthèse à partir d'un pointage réel.
 * Les colonnes calculées sont recalculées à chaque pointage pour refléter
 * l'ensemble de la journée (arrivée, pause, reprise, départ).
 */
export function construireLigneSynthese(pointage, existante = []) {
  const ligne = Array.from({ length: COLONNES_SYNTHESE.length }, (_, index) => existante[index] ?? "");
  ligne[0] = pointage.date_local || ligne[0];
  ligne[1] = pointage.employe || ligne[1];
  ligne[2] = pointage.poste || ligne[2];
  ligne[14] = pointage.matricule || ligne[14];

  const indexHeure = INDEX_HEURE[pointage.type];
  if (indexHeure !== undefined && pointage.heure_locale) {
    const heureActuelle = String(ligne[indexHeure] || "");
    const plusRecent =
      !heureActuelle ||
      (pointage.type === "depart" ? pointage.heure_locale > heureActuelle : pointage.heure_locale < heureActuelle);
    if (plusRecent) ligne[indexHeure] = pointage.heure_locale;
  }

  const methodes = String(ligne[15] || "");
  const nouvelleMethode = `${LIBELLES_TYPE[pointage.type] || pointage.type} : ${pointage.methode}`;
  if (!methodes.split(";").some(partie => partie.trim() === nouvelleMethode)) {
    ligne[15] = methodes ? `${methodes}; ${nouvelleMethode}` : nouvelleMethode;
  }

  /* Retard d'arrivée : conservé même si le départ arrive ensuite. */
  const retardArrivee = pointage.type === "arrivee" ? Math.max(0, Number(pointage.retard_minutes) || 0) : 0;
  ligne[8] = String(Math.max(0, Number(ligne[8]) || 0, retardArrivee));

  const arrivee = minutesHoraire(ligne[3]);
  const debutPause = minutesHoraire(ligne[4]);
  const finPause = minutesHoraire(ligne[5]);
  const depart = minutesHoraire(ligne[6]);

  ligne[9] = debutPause === null ? "" : String(Math.max(0, debutPause - HORAIRE.debutPause));
  ligne[10] =
    debutPause === null || finPause === null
      ? ""
      : String(Math.max(0, DUREE_PAUSE - (finPause - debutPause)));
  ligne[11] = depart === null ? "" : String(Math.max(0, HORAIRE.depart - depart));

  const total = [8, 9, 10, 11].reduce((somme, index) => somme + (Number(ligne[index]) || 0), 0);
  ligne[12] = String(total);
  ligne[7] = total > 0 ? "EN RETARD" : "À l'heure";

  if (arrivee !== null && depart !== null) {
    const travaillees =
      debutPause !== null && finPause !== null
        ? debutPause - arrivee + (depart - finPause)
        : depart - arrivee - DUREE_PAUSE;
    ligne[13] = formatDuree(travaillees);
  } else {
    ligne[13] = "";
  }

  return ligne;
}

/**
 * Alimente l'onglet « Synthèse » : une ligne par employé et par jour. Les
 * colonnes de retard reçoivent un fond rouge.
 */
async function ecrireSynthese(client, spreadsheetId, pointages) {
  if (!pointages.length) return { ok: true, lignes: 0, en_retard: 0 };

  const metadonnees = await client.request({
    url: `${urlClasseur(spreadsheetId)}?fields=sheets.properties.sheetId,sheets.properties.title`,
    method: "GET",
  });
  let onglet = (metadonnees.data?.sheets || []).find(item => item.properties?.title === NOM_SYNTHESE);
  const misesEnPage = [];

  if (!onglet) {
    const creation = await client.request({
      url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
      method: "POST",
      data: { requests: [{ addSheet: { properties: { title: NOM_SYNTHESE } } }] },
    });
    onglet = creation.data?.replies?.[0]?.addSheet?.properties;
    if (!onglet) throw new Error("Impossible de créer l'onglet « Synthèse ».");
  }
  const sheetId = Number(onglet.properties?.sheetId ?? onglet.sheetId);
  if (!Number.isFinite(sheetId)) throw new Error("Identifiant de l'onglet « Synthèse » introuvable.");
  misesEnPage.push({
    updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
      fields: "gridProperties.frozenRowCount",
    },
  });

  /* Les en-têtes sont réécrits à chaque lot : migre un ancien onglet 11 colonnes. */
  await client.request({
    url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE)}!A1:P1`,
    method: "PUT",
    params: { valueInputOption: "RAW" },
    data: { values: [COLONNES_SYNTHESE] },
  });
  misesEnPage.push({
    repeatCell: {
      range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 16 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.12, green: 0.24, blue: 0.45 },
          textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
        },
      },
      fields: "userEnteredFormat(backgroundColor,textFormat)",
    },
  });

  const lecture = await client.request({
    url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE)}!A2:P5000`,
    method: "GET",
  });
  const parCle = new Map();
  (lecture.data?.values || []).forEach((valeurs, index) => {
    const ligne = migrerLigneSynthese(valeurs);
    const cle = `${ligne[0] || ""}|${ligne[14] || ""}`;
    if (cle !== "|") parCle.set(cle, { numero: index + 2, valeurs: ligne });
  });

  const modifiees = new Map();
  for (const pointage of pointages) {
    const cle = cleSynthese(pointage);
    const precedente = modifiees.get(cle) || parCle.get(cle);
    modifiees.set(cle, {
      numero: precedente?.numero ?? null,
      valeurs: construireLigneSynthese(pointage, precedente?.valeurs || []),
    });
  }

  const aAjouter = [];
  const aModifier = [];
  const cellulesRouge = [];
  let prochaineLigne = (lecture.data?.values || []).length + 2;
  let enRetard = 0;

  for (const { numero, valeurs } of modifiees.values()) {
    const ligne = numero ?? prochaineLigne++;
    if (numero) aModifier.push({ range: `${NOM_SYNTHESE}!A${ligne}:P${ligne}`, values: [valeurs] });
    else aAjouter.push(valeurs);

    /* On efface d'abord l'ancien fond des colonnes de retard : une mise à jour
       ne doit pas conserver le rouge d'un pointage précédent devenu sans retard. */
    misesEnPage.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: ligne - 1,
          endRowIndex: ligne,
          startColumnIndex: 7,
          endColumnIndex: 13,
        },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 } } },
        fields: "userEnteredFormat.backgroundColor",
      },
    });

    const total = Number(valeurs[12]) || 0;
    if (total > 0) {
      enRetard += 1;
      const colonnes = [7, 12, ...[8, 9, 10, 11].filter(index => (Number(valeurs[index]) || 0) > 0)]
        .filter((index, position, liste) => liste.indexOf(index) === position);
      for (const index of colonnes) {
        cellulesRouge.push({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: ligne - 1,
              endRowIndex: ligne,
              startColumnIndex: index,
              endColumnIndex: index + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 1, green: 0.82, blue: 0.82 },
                textFormat: { bold: true, foregroundColor: { red: 0.6, green: 0, blue: 0 } },
              },
            },
            fields: "userEnteredFormat(backgroundColor,textFormat)",
          },
        });
      }
    }
  }

  if (aAjouter.length) {
    await client.request({
      url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE)}!A:P:append`,
      method: "POST",
      params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
      data: { values: aAjouter },
    });
  }
  if (aModifier.length) {
    await client.request({
      url: `${urlClasseur(spreadsheetId)}/values:batchUpdate`,
      method: "POST",
      params: { valueInputOption: "USER_ENTERED" },
      data: { valueInputOption: "USER_ENTERED", data: aModifier },
    });
  }
  const requetes = [...misesEnPage, ...cellulesRouge];
  if (requetes.length) {
    await client.request({
      url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
      method: "POST",
      data: { requests: requetes },
    });
  }

  return { ok: true, lignes: modifiees.size, en_retard: enRetard };
}

/**
 * Écriture réelle des pointages. `ids` permet de renvoyer la ligne Sheets
 * attribuée à chaque pointage (colonne ID de la ligne A:H). `pointages`
 * contient les données structurées nécessaires à l'onglet Synthèse.
 */
export async function ecrireLignes({ spreadsheetId, sheetName, lignes, ids = [], pointages = [] }) {
  if (!lignes.length) {
    return {
      ecrit: 0,
      lignes: [],
      mode: modeTestLocal() ? "test-local" : "google",
      synthese: { ok: true, lignes: 0, en_retard: 0 },
    };
  }
  if (modeTestLocal()) {
    journaliser("sheets_ecriture_test", spreadsheetId, `${sheetName} · ${lignes.length} ligne(s) non écrite(s)`);
    return {
      ecrit: lignes.length,
      mode: "test-local",
      lignes: ids.map((id, index) => ({ id, ligne: index + 1 })),
      synthese: { ok: true, lignes: 0, en_retard: 0 },
    };
  }

  const { client } = await obtenirClient(spreadsheetId);
  await obtenirOnglet(client, spreadsheetId, sheetName);
  const valeurs = lignes.map(ligne => ligne.map(sansFormule));

  const reponse = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A:H:append`,
    method: "POST",
    params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    data: { values: valeurs },
  });

  const range = reponse.data?.updates?.updatedRange || "";
  const correspondance = range.match(/!A(\d+)/);
  if (!correspondance) throw new Error("Impossible de localiser les lignes écrites dans le classeur.");
  const premiere = Number(correspondance[1]);

  let synthese;
  try {
    synthese = await ecrireSynthese(client, spreadsheetId, pointages);
  } catch (erreur) {
    synthese = { ok: false, message: String(erreur.message || erreur) };
    journaliser("synthese_echec", spreadsheetId, `${NOM_SYNTHESE} · ${synthese.message}`);
  }

  return {
    ecrit: valeurs.length,
    mode: "google",
    range,
    lignes: ids.map((id, index) => ({ id, ligne: premiere + index })),
    synthese,
  };
}
