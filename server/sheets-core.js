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
  "Site",
];

export const NOM_SYNTHESE = "Synthèse";

/** Structure demandée : 14 colonnes métier + matricule, méthodes et site. */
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
  "Site",
];

const INDEX_HEURE = { arrivee: 3, pause: 4, reprise: 5, depart: 6 };
const LIBELLES_TYPE = { arrivee: "Arrivée", pause: "Pause", reprise: "Reprise", depart: "Départ" };

/** Valeur affichée quand un départ flexible n'a pas été enregistré. */
export const NON_MARQUE = "Non-marqué";

/** Marqueur de statut d'une ligne de synthèse issue d'un poste flexible. */
export const STATUT_FLEXIBLE = "Flexible";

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
  ligne[16] = pointage.site || ligne[16];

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

/** Normalise une heure en « HH:MM » ; renvoie une chaîne vide si invalide. */
export function normaliserHeure(valeur) {
  const minutes = minutesHoraire(valeur);
  if (minutes === null) return "";
  return formatDuree(minutes);
}

/** Un pointage flexible est traité par paires arrivée/départ, sans horaire fixe. */
export function estPointageFlexible(pointage) {
  return String(pointage?.poste_mode || "") === "flexible";
}

/** Une ligne de synthèse existante provient-elle d'un poste flexible ? */
export function estLigneFlexible(ligne) {
  return String(ligne?.[7] || "").trim() === STATUT_FLEXIBLE;
}

/** Clé de déduplication d'une arrivée flexible : jour, employé et heure d'arrivée. */
export function cleSyntheseFlexible(pointage) {
  const arrivee = normaliserHeure(pointage?.heure_locale);
  return `${pointage?.date_local || ""}|${pointage?.matricule || pointage?.employe || ""}|${arrivee}`;
}

function ajouterMethode(ligne, pointage) {
  const methodes = String(ligne[15] || "");
  const nouvelle = `${LIBELLES_TYPE[pointage.type] || pointage.type} : ${pointage.methode}`;
  if (!methodes.split(";").some(partie => partie.trim() === nouvelle)) {
    ligne[15] = methodes ? `${methodes}; ${nouvelle}` : nouvelle;
  }
}

function heuresTravaillees(arrivee, depart) {
  const debut = minutesHoraire(arrivee);
  const fin = minutesHoraire(depart);
  if (debut === null || fin === null) return "";
  let duree = fin - debut;
  if (duree < 0) duree += 24 * 60;
  return formatDuree(duree);
}

function ligneVide() {
  return Array.from({ length: COLONNES_SYNTHESE.length }, () => "");
}

/**
 * État mutable de la synthèse flexible pour un lot de pointages.
 * `existantes` provient de la lecture de l'onglet (lignes déjà écrites).
 */
export function creerEtatSyntheseFlexible(existantes = []) {
  return {
    lignes: existantes.map(item => ({
      numero: item.numero ?? null,
      valeurs: Array.from(
        { length: COLONNES_SYNTHESE.length },
        (_, index) => item.valeurs?.[index] ?? "",
      ),
      touche: false,
      surlignerArrivee: false,
      surlignerDepart: false,
    })),
  };
}

/**
 * Applique un pointage flexible à l'état :
 * - une arrivée sans départ précédent ouvre une nouvelle ligne ;
 * - une nouvelle arrivée clôture l'arrivée encore ouverte en « Non-marqué » ;
 * - un départ clôture l'arrivée ouverte la plus récente.
 * Les lignes touchées sont marquées pour l'écriture (ajout ou mise à jour).
 */
export function appliquerPointageFlexible(etat, pointage) {
  const heure = normaliserHeure(pointage?.heure_locale);
  if (!heure) return null;

  const date = pointage.date_local || "";
  const matricule = pointage.matricule || pointage.employe || "";
  const identite = pointage.employe || "";
  const poste = pointage.poste || "";
  const site = pointage.site || "";

  const correspond = ligne =>
    ligne.valeurs[0] === date && ligne.valeurs[14] === matricule && estLigneFlexible(ligne.valeurs);

  if (pointage.type === "arrivee") {
    /* Rejeu d'une arrivée déjà écrite : simple mise à jour des métadonnées.
       Ce contrôle doit précéder la clôture des arrivées ouvertes, sinon le
       rejeu fermerait sa propre ligne. */
    const existante = etat.lignes.find(
      ligne => correspond(ligne) && normaliserHeure(ligne.valeurs[3]) === heure,
    );
    if (existante) {
      existante.valeurs[1] = identite || existante.valeurs[1];
      existante.valeurs[2] = poste || existante.valeurs[2];
      existante.valeurs[16] = site || existante.valeurs[16];
      ajouterMethode(existante.valeurs, pointage);
      existante.touche = true;
      return existante;
    }

    /* Nouvelle arrivée : clôture l'arrivée encore ouverte de la même journée. */
    for (const ligne of etat.lignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      ligne.valeurs[6] = NON_MARQUE;
      ligne.valeurs[13] = "";
      ligne.surlignerDepart = true;
      ligne.touche = true;
    }

    const valeurs = ligneVide();
    valeurs[0] = date;
    valeurs[1] = identite;
    valeurs[2] = poste;
    valeurs[3] = heure;
    valeurs[7] = STATUT_FLEXIBLE;
    valeurs[14] = matricule;
    valeurs[16] = site;
    ajouterMethode(valeurs, pointage);
    const ligne = {
      numero: null,
      valeurs,
      touche: true,
      surlignerArrivee: false,
      surlignerDepart: false,
    };
    etat.lignes.push(ligne);
    return ligne;
  }

  if (pointage.type === "depart") {
    /* Ferme l'arrivée ouverte la plus récente (heure d'arrivée la plus tardive). */
    let ouverte = null;
    for (const ligne of etat.lignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      if (!ouverte || normaliserHeure(ligne.valeurs[3]) > normaliserHeure(ouverte.valeurs[3])) {
        ouverte = ligne;
      }
    }

    if (ouverte) {
      ouverte.valeurs[6] = heure;
      ouverte.valeurs[13] = heuresTravaillees(ouverte.valeurs[3], heure);
      ouverte.valeurs[16] = site || ouverte.valeurs[16];
      ajouterMethode(ouverte.valeurs, pointage);
      ouverte.touche = true;
      return ouverte;
    }

    /* Rejeu d'un départ déjà écrit au même horaire : rien à ajouter. */
    const deja = etat.lignes.find(
      ligne => correspond(ligne) && normaliserHeure(ligne.valeurs[6]) === heure,
    );
    if (deja) return deja;

    /* Départ sans arrivée connue : ligne ouverte avec arrivée « Non-marqué ». */
    const valeurs = ligneVide();
    valeurs[0] = date;
    valeurs[1] = identite;
    valeurs[2] = poste;
    valeurs[3] = NON_MARQUE;
    valeurs[6] = heure;
    valeurs[7] = STATUT_FLEXIBLE;
    valeurs[14] = matricule;
    valeurs[16] = site;
    ajouterMethode(valeurs, pointage);
    const ligne = {
      numero: null,
      valeurs,
      touche: true,
      surlignerArrivee: true,
      surlignerDepart: false,
    };
    etat.lignes.push(ligne);
    return ligne;
  }

  return null;
}
