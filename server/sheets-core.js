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

/** Ancien nom (rétrocompatibilité) : remplacé par Synthèse Employé. */
export const NOM_SYNTHESE_LEGACY = "Synthèse";
/** Synthèse des postes standards (employés). */
export const NOM_SYNTHESE_EMPLOYE = "Synthèse Employé";
/** Synthèse des postes flexibles (enseignants). */
export const NOM_SYNTHESE_ENSEIGNANT = "Synthèse Enseignant";
/** Alias conservé pour compatibilité avec les anciens imports. */
export const NOM_SYNTHESE = NOM_SYNTHESE_EMPLOYE;

/** Structure employé (standard) : 14 colonnes métier + matricule, méthodes et site. */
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

/** Structure enseignant (flexible) : une ligne par paire arrivée/départ. */
export const COLONNES_SYNTHESE_ENSEIGNANT = [
  "Date",
  "Matricule",
  "Employé",
  "Département",
  "Site",
  "Arrivée",
  "Départ",
  "Total heures (ligne)",
  "Total heures journée",
  "Méthodes",
];

const INDEX_HEURE = { arrivee: 3, pause: 4, reprise: 5, depart: 6 };
const LIBELLES_TYPE = { arrivee: "Arrivée", pause: "Pause", reprise: "Reprise", depart: "Départ" };

/** Valeur affichée quand un départ flexible n'a pas été enregistré. */
export const NON_MARQUE = "Non-marqué";

/** Marqueur de statut d'une ligne de synthèse issue d'un poste flexible (ancien format). */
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

/** Clé de regroupement d'une ligne de synthèse standard : un employé, un jour. */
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
 * Construit ou met à jour une ligne de synthèse standard à partir d'un pointage réel.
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

/** Une ligne de synthèse existante provient-elle d'un poste flexible (ancien format) ? */
export function estLigneFlexible(ligne) {
  return String(ligne?.[7] || "").trim() === STATUT_FLEXIBLE;
}

/** Clé de déduplication d'une arrivée flexible : jour, employé et heure d'arrivée. */
export function cleSyntheseFlexible(pointage) {
  const arrivee = normaliserHeure(pointage?.heure_locale);
  return `${pointage?.date_local || ""}|${pointage?.matricule || pointage?.employe || ""}|${arrivee}`;
}

function ajouterMethode(ligne, pointage, indexMethodes = 15) {
  const methodes = String(ligne[indexMethodes] || "");
  const nouvelle = `${LIBELLES_TYPE[pointage.type] || pointage.type} : ${pointage.methode}`;
  if (!methodes.split(";").some(partie => partie.trim() === nouvelle)) {
    ligne[indexMethodes] = methodes ? `${methodes}; ${nouvelle}` : nouvelle;
  }
}

function heuresTravaillees(arrivee, depart) {
  const debut = minutesHoraire(arrivee);
  const fin = minutesHoraire(depart);
  if (debut === null || fin === null) return "";
  const duree = fin - debut;
  // Durée négative = incohérence (départ avant arrivée) : ne pas inventer un total.
  if (duree < 0) return "";
  return formatDuree(duree);
}

function ligneVideEnseignant() {
  return Array.from({ length: COLONNES_SYNTHESE_ENSEIGNANT.length }, () => "");
}

function cleJourEnseignant(date, matricule) {
  return `${date || ""}|${matricule || ""}`;
}

function minutesDepuisHoraire(valeur) {
  const normalise = normaliserHeure(valeur);
  if (!normalise) return Number.POSITIVE_INFINITY;
  const [h, m] = normalise.split(":").map(Number);
  return h * 60 + m;
}

/**
 * État mutable de la synthèse enseignant pour un lot de pointages.
 * `existantes` provient de la lecture de l'onglet (lignes déjà écrites).
 * Les lignes "suite" (colonnes identité vides) héritent la clé du groupe précédent.
 */
export function creerEtatSyntheseEnseignant(existantes = []) {
  let derniereCle = "";
  let dernierDate = "";
  let dernierMatricule = "";
  let dernierEmploye = "";
  let dernierDepartement = "";
  let dernierSite = "";
  return {
    lignes: existantes.map(item => {
      const valeurs = Array.from(
        { length: COLONNES_SYNTHESE_ENSEIGNANT.length },
        (_, index) => item.valeurs?.[index] ?? "",
      );
      const date = String(valeurs[0] || "").trim();
      const matricule = String(valeurs[1] || "").trim();
      if (date || matricule) {
        derniereCle = cleJourEnseignant(date, matricule);
        dernierDate = date;
        dernierMatricule = matricule;
        dernierEmploye = String(valeurs[2] || "");
        dernierDepartement = String(valeurs[3] || "");
        dernierSite = String(valeurs[4] || "");
      } else if (derniereCle) {
        // Ligne de suite : on restaure la clé (l'affichage sera re-compacté au recalcul).
        valeurs[0] = dernierDate;
        valeurs[1] = dernierMatricule;
        if (!valeurs[2]) valeurs[2] = dernierEmploye;
        if (!valeurs[3]) valeurs[3] = dernierDepartement;
        if (!valeurs[4]) valeurs[4] = dernierSite;
      }
      return {
        numero: item.numero ?? null,
        valeurs,
        cleJour: (date || matricule) ? cleJourEnseignant(date, matricule) : derniereCle,
        touche: false,
        surlignerArrivee: false,
        surlignerDepart: false,
      };
    }),
  };
}

function ligneEnseignantPourEtat(etat, cleJour, valeurs) {
  return {
    numero: null,
    valeurs,
    cleJour,
    touche: true,
    surlignerArrivee: false,
    surlignerDepart: false,
  };
}

/**
 * Applique un pointage enseignant (flexible) à l'état :
 * - une arrivée sans départ précédent ouvre une nouvelle ligne ;
 * - une nouvelle arrivée clôture l'arrivée encore ouverte en « Non-marqué » ;
 * - un départ clôture l'arrivée ouverte la plus récente.
 * Les totaux de journée sont recalculés pour les journées touchées.
 */
export function appliquerPointageEnseignant(etat, pointage) {
  const heure = normaliserHeure(pointage?.heure_locale);
  if (!heure) return null;

  const date = pointage.date_local || "";
  const matricule = pointage.matricule || pointage.employe || "";
  const identite = pointage.employe || "";
  const poste = pointage.poste || "";
  const site = pointage.site || "";
  const cleJour = cleJourEnseignant(date, matricule);

  const correspond = ligne => ligne.cleJour === cleJour;

  let touche = null;

  if (pointage.type === "arrivee") {
    /* Rejeu d'une arrivée déjà écrite : simple mise à jour des métadonnées. */
    const existante = etat.lignes.find(
      ligne => correspond(ligne) && normaliserHeure(ligne.valeurs[5]) === heure,
    );
    if (existante) {
      existante.valeurs[2] = identite || existante.valeurs[2];
      existante.valeurs[3] = poste || existante.valeurs[3];
      existante.valeurs[4] = site || existante.valeurs[4];
      ajouterMethode(existante.valeurs, pointage, 9);
      existante.touche = true;
      touche = existante;
    } else {
      /* Nouvelle arrivée : clôture l'arrivée encore ouverte de la même journée. */
      for (const ligne of etat.lignes) {
        if (!correspond(ligne)) continue;
        if (normaliserHeure(ligne.valeurs[6])) continue;
        ligne.valeurs[6] = NON_MARQUE;
        ligne.valeurs[7] = "";
        ligne.surlignerDepart = true;
        ligne.touche = true;
      }

      const valeurs = ligneVideEnseignant();
      valeurs[0] = date;
      valeurs[1] = matricule;
      valeurs[2] = identite;
      valeurs[3] = poste;
      valeurs[4] = site;
      valeurs[5] = heure;
      ajouterMethode(valeurs, pointage, 9);
      const ligne = ligneEnseignantPourEtat(etat, cleJour, valeurs);
      etat.lignes.push(ligne);
      touche = ligne;
    }
  } else if (pointage.type === "depart") {
    /* Ferme l'arrivée ouverte la plus récente (heure d'arrivée la plus tardive). */
    let ouverte = null;
    for (const ligne of etat.lignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      if (!ouverte || normaliserHeure(ligne.valeurs[5]) > normaliserHeure(ouverte.valeurs[5])) {
        ouverte = ligne;
      }
    }

    if (ouverte) {
      ouverte.valeurs[6] = heure;
      ouverte.valeurs[7] = heuresTravaillees(ouverte.valeurs[5], heure);
      ouverte.valeurs[4] = site || ouverte.valeurs[4];
      ajouterMethode(ouverte.valeurs, pointage, 9);
      ouverte.touche = true;
      touche = ouverte;
    } else {
      /* Rejeu d'un départ déjà écrit au même horaire : rien à ajouter. */
      const deja = etat.lignes.find(
        ligne => correspond(ligne) && normaliserHeure(ligne.valeurs[6]) === heure,
      );
      if (deja) {
        ajouterMethode(deja.valeurs, pointage, 9);
        deja.touche = true;
        touche = deja;
      } else {
        /* Départ sans arrivée connue : ligne ouverte avec arrivée « Non-marqué ». */
        const valeurs = ligneVideEnseignant();
        valeurs[0] = date;
        valeurs[1] = matricule;
        valeurs[2] = identite;
        valeurs[3] = poste;
        valeurs[4] = site;
        valeurs[5] = NON_MARQUE;
        valeurs[6] = heure;
        valeurs[7] = "";
        ajouterMethode(valeurs, pointage, 9);
        const ligne = ligneEnseignantPourEtat(etat, cleJour, valeurs);
        ligne.surlignerArrivee = true;
        etat.lignes.push(ligne);
        touche = ligne;
      }
    }
  } else {
    return null;
  }

  recalculerTotalJourneeEnseignant(etat, cleJour);
  return touche;
}

/**
 * Recalcule le total journée et compacte l'affichage du groupe (employé/jour) :
 * - 1ère ligne (par heure d'arrivée) : identité + total journée.
 * - lignes suivantes : colonnes identité et total journée laissées vides.
 */
export function recalculerTotalJourneeEnseignant(etat, cleJour) {
  const concernees = etat.lignes.filter(ligne => ligne.cleJour === cleJour);
  if (!concernees.length) return;

  // Ordre stable : conserver l'ordre des lignes dans la feuille.
  concernees.sort((a, b) => {
    const pa = etat.lignes.indexOf(a);
    const pb = etat.lignes.indexOf(b);
    return pa - pb;
  });

  let total = 0;
  for (const ligne of concernees) {
    const minutes = minutesHoraire(ligne.valeurs[7]);
    if (minutes !== null) total += minutes;
  }
  const totalTexte = concernees.some(ligne => minutesHoraire(ligne.valeurs[7]) !== null)
    ? formatDuree(total)
    : "";

  // Référence d'identité (première valeur non vide du groupe).
  const ref = { date: "", matricule: "", employe: "", poste: "", site: "" };
  for (const ligne of concernees) {
    ref.date = ref.date || String(ligne.valeurs[0] || "");
    ref.matricule = ref.matricule || String(ligne.valeurs[1] || "");
    ref.employe = ref.employe || String(ligne.valeurs[2] || "");
    ref.poste = ref.poste || String(ligne.valeurs[3] || "");
    ref.site = ref.site || String(ligne.valeurs[4] || "");
  }

  concernees.forEach((ligne, index) => {
    const premiere = index === 0;
    const voulu = [
      premiere ? ref.date : "",
      premiere ? ref.matricule : "",
      premiere ? ref.employe : "",
      premiere ? ref.poste : "",
      premiere ? ref.site : "",
      ligne.valeurs[5],
      ligne.valeurs[6],
      ligne.valeurs[7],
      premiere ? totalTexte : "",
      ligne.valeurs[9],
    ];
    for (let i = 0; i < voulu.length; i++) {
      if (ligne.valeurs[i] !== voulu[i]) {
        ligne.valeurs[i] = voulu[i];
        ligne.touche = true;
      }
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Compatibilité ancien format flexible (conservé, non utilisé par défaut).   */
/* -------------------------------------------------------------------------- */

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
 * Applique un pointage flexible à l'état (ancien format 17 colonnes).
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
    const ligne = { numero: null, valeurs, touche: true, surlignerArrivee: false, surlignerDepart: false };
    etat.lignes.push(ligne);
    return ligne;
  }

  if (pointage.type === "depart") {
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

    const deja = etat.lignes.find(
      ligne => correspond(ligne) && normaliserHeure(ligne.valeurs[6]) === heure,
    );
    if (deja) return deja;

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
    const ligne = { numero: null, valeurs, touche: true, surlignerArrivee: true, surlignerDepart: false };
    etat.lignes.push(ligne);
    return ligne;
  }

  return null;
}
