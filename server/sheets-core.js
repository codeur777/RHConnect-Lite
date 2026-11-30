/**
 * Règles pures du classeur Google Sheet, partagées par l'API Node locale et par
 * le Worker Cloudflare. Aucune dépendance à Node, Google ou au système de
 * fichiers : uniquement les colonnes, le nettoyage et les calculs de synthèse.
 */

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

/** Empêche l'interprétation des valeurs comme formules Google Sheets. */
export function sansFormule(valeur) {
  const texte = String(valeur ?? "");
  return /^[=+\-@]/.test(texte) ? `'${texte}` : texte;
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
export function migrerLigneSynthese(valeurs) {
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
