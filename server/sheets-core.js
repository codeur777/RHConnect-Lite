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
  /* Colonnes masquées : le journal devient la source de vérité signée de la
     synthèse flexible (mode du poste, validation, date/heure locales exactes). */
  "Mode poste",
  "Validation",
  "Date locale",
  "Heure locale",
];

/** Index de la première colonne masquée du journal (J). */
export const COLONNE_MASQUEE_JOURNAL = 9;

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

/** Structure enseignant (flexible) : une ligne par paire arrivée/départ (A:J).
 *  L'ID et l'horodatage exact des pointages sont conservés uniquement en mémoire
 *  dans l'état de reconstruction (jamais écrits dans la feuille) : chaque pointage
 *  reste attaché à sa propre ligne, quel que soit l'ordre des lots de synchronisation. */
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
  const connues = new Set(methodes.split(";").map(partie => partie.trim()).filter(Boolean));
  connues.add(nouvelle);
  /* Ordre canonique : le résultat ne dépend jamais de l'ordre des lots reçus. */
  const ordre = Object.values(LIBELLES_TYPE);
  ligne[indexMethodes] = [...connues].sort((a, b) => {
    const pa = ordre.findIndex(libelle => a.startsWith(`${libelle} : `));
    const pb = ordre.findIndex(libelle => b.startsWith(`${libelle} : `));
    return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || a.localeCompare(b);
  }).join("; ");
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
      const source = item.valeurs || [];
      return {
        numero: item.numero ?? null,
        valeurs,
        cleJour: (date || matricule) ? cleJourEnseignant(date, matricule) : derniereCle,
        idArrivee: String(item.idArrivee ?? source[10] ?? ""),
        idDepart: String(item.idDepart ?? source[11] ?? ""),
        tsArrivee: String(item.tsArrivee ?? source[12] ?? ""),
        tsDepart: String(item.tsDepart ?? source[13] ?? ""),
        touche: false,
        surlignerArrivee: false,
        surlignerDepart: false,
      };
    }),
  };
}

function ligneEnseignantPourEtat(etat, cleJour, valeurs, signature = {}) {
  return {
    numero: null,
    valeurs,
    cleJour,
    idArrivee: String(signature.idArrivee || ""),
    idDepart: String(signature.idDepart || ""),
    tsArrivee: String(signature.tsArrivee || ""),
    tsDepart: String(signature.tsDepart || ""),
    touche: true,
    surlignerArrivee: false,
    surlignerDepart: false,
  };
}

function idPointage(pointage) {
  return String(pointage?.id || "").trim();
}

function horodatagePointage(pointage) {
  return String(pointage?.horodatage || "").trim();
}

/** Ordre total déterministe : horodatage exact (UTC ISO) puis ID du pointage. */
export function comparerPointagesChronologiquement(a, b) {
  const ta = horodatagePointage(a);
  const tb = horodatagePointage(b);
  if (ta !== tb) return ta < tb ? -1 : 1;
  return idPointage(a).localeCompare(idPointage(b));
}

/**
 * Reconstruit les pointages flexibles à partir du journal A:K du classeur.
 * Chaque ligne porte son ID (G), son horodatage exact (A), son mode (J) et son
 * état de validation (K) : la synthèse enseignant est une projection pure de ce
 * journal triée par horodatage, indépendante de l'ordre des lots reçus.
 * `postesFlexibles` sert uniquement de repli pour les lignes antérieures à J.
 */
export function pointagesDepuisJournal(lignesJournal, postesFlexibles = new Set()) {
  const resultat = [];
  const vus = new Set();
  for (const valeurs of lignesJournal) {
    const horodatage = String(valeurs?.[0] || "").trim();
    const poste = String(valeurs?.[1] || "").trim();
    const type = String(valeurs?.[2] || "").trim().toLowerCase();
    const mode = String(valeurs?.[9] || "").trim();
    const validation = String(valeurs?.[10] || "").trim();
    const id = String(valeurs?.[6] || "").trim();
    if (!horodatage || !["arrivee", "depart"].includes(type)) continue;
    if (validation === "a_valider") continue;
    if (mode !== "flexible" && (mode || !postesFlexibles.has(poste))) continue;
    if (id && vus.has(id)) continue;
    if (id) vus.add(id);
    const identite = String(valeurs?.[4] || "");
    const parties = identite.split(" — ");
    resultat.push({
      id,
      horodatage,
      date_local: String(valeurs?.[11] || "").trim() || horodatage.slice(0, 10),
      heure_locale: String(valeurs?.[12] || "").trim() || horodatage.slice(11, 16),
      type,
      methode: String(valeurs?.[3] || "").trim(),
      identite,
      matricule: parties[0]?.trim() || identite,
      employe: parties[1]?.trim() || identite,
      poste,
      site: String(valeurs?.[8] || "").trim(),
      poste_mode: "flexible",
    });
  }
  return resultat.sort(comparerPointagesChronologiquement);
}

/**
 * Applique un pointage enseignant (flexible) à l'état. Chaque ligne est signée
 * par l'ID et l'horodatage exact du pointage d'arrivée et/ou de départ :
 * - rejouer un pointage déjà signé ne crée jamais de ligne ni ne décale rien ;
 * - un départ ferme l'arrivée ouverte la plus récente d'horodatage <= au sien ;
 * - un départ arrivé avant son arrivée crée une ligne en attente signée par son
 *   ID, que l'arrivée retrouvera même si elle est synchronisée plus tard ;
 * - une nouvelle arrivée ne clôture que les arrivées ouvertes antérieures.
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
  const id = idPointage(pointage);
  const ts = horodatagePointage(pointage);

  const correspond = ligne => ligne.cleJour === cleJour;
  const actualiserMeta = ligne => {
    ligne.valeurs[2] = identite || ligne.valeurs[2];
    ligne.valeurs[3] = poste || ligne.valeurs[3];
    ligne.valeurs[4] = site || ligne.valeurs[4];
    ligne.touche = true;
  };

  let touche = null;

  if (pointage.type === "arrivee") {
    /* Rejeu d'une arrivée déjà signée : simple mise à jour des métadonnées. */
    if (id) {
      const signee = etat.lignes.find(ligne => correspond(ligne) && ligne.idArrivee === id);
      if (signee) {
        actualiserMeta(signee);
        ajouterMethode(signee.valeurs, pointage, 9);
        recalculerTotalJourneeEnseignant(etat, cleJour);
        return signee;
      }
    }

    /* Départ reçu avant son arrivée : l'arrivée se rattache à CE départ
       (le plus proche postérieur), jamais à une autre paire. */
    if (ts) {
      const enAttente = etat.lignes
        .filter(
          ligne =>
            correspond(ligne) &&
            !ligne.idArrivee &&
            ligne.idDepart &&
            String(ligne.tsDepart || "") > ts,
        )
        .sort((a, b) =>
          String(a.tsDepart || "").localeCompare(String(b.tsDepart || "")),
        )[0];
      if (enAttente) {
        enAttente.valeurs[5] = heure;
        enAttente.idArrivee = id;
        enAttente.tsArrivee = ts;
        enAttente.valeurs[7] = heuresTravaillees(heure, enAttente.valeurs[6]);
        enAttente.surlignerArrivee = false;
        enAttente.touche = true;
        actualiserMeta(enAttente);
        ajouterMethode(enAttente.valeurs, pointage, 9);
        recalculerTotalJourneeEnseignant(etat, cleJour);
        return enAttente;
      }
    }

    /* Nouvelle arrivée : clôture uniquement les arrivées ouvertes antérieures.
       Une arrivée postérieure (reçue dans un lot plus tôt) reste ouverte. */
    for (const ligne of etat.lignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      const debut = String(ligne.tsArrivee || "");
      if (ts && debut && debut >= ts) continue;
      ligne.valeurs[6] = NON_MARQUE;
      ligne.valeurs[7] = "";
      ligne.idDepart = "";
      ligne.tsDepart = "";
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
    touche = ligneEnseignantPourEtat(etat, cleJour, valeurs, { idArrivee: id, tsArrivee: ts });
    etat.lignes.push(touche);
  } else if (pointage.type === "depart") {
    /* Rejeu d'un départ déjà signé : simple mise à jour des métadonnées. */
    if (id) {
      const signee = etat.lignes.find(ligne => correspond(ligne) && ligne.idDepart === id);
      if (signee) {
        actualiserMeta(signee);
        ajouterMethode(signee.valeurs, pointage, 9);
        recalculerTotalJourneeEnseignant(etat, cleJour);
        return signee;
      }
    }

    /* Ferme l'arrivée ouverte la plus récente dont l'horodatage précède ce départ. */
    let ouverte = null;
    for (const ligne of etat.lignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      const debut = String(ligne.tsArrivee || "");
      if (ts && debut && debut > ts) continue;
      if (
        !ouverte ||
        debut > String(ouverte.tsArrivee || "") ||
        (!debut && String(ouverte.tsArrivee || ""))
      ) {
        ouverte = ligne;
      }
    }

    if (ouverte) {
      ouverte.valeurs[6] = heure;
      ouverte.idDepart = id;
      ouverte.tsDepart = ts;
      ouverte.valeurs[7] = heuresTravaillees(ouverte.valeurs[5], heure);
      ouverte.surlignerDepart = false;
      ouverte.touche = true;
      actualiserMeta(ouverte);
      ajouterMethode(ouverte.valeurs, pointage, 9);
      recalculerTotalJourneeEnseignant(etat, cleJour);
      return ouverte;
    }

    /* Départ sans arrivée connue : ligne en attente signée par l'ID du départ.
       L'arrivée correspondante viendra s'y rattacher, même synchronisée après. */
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
    touche = ligneEnseignantPourEtat(etat, cleJour, valeurs, { idDepart: id, tsDepart: ts });
    touche.surlignerArrivee = true;
    etat.lignes.push(touche);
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

/**
 * Regroupe toutes les lignes d'un même bloc Date + Matricule en un bloc contigu.
 * Le journal étant trié globalement par horodatage, deux employés actifs le même
 * jour s'entrelacent : sans regroupement, leurs paires ne sont plus contiguës,
 * les fusions verticales sont ignorées et le total journée est scindé.
 * Blocs ordonnés par date, premier horodatage puis clé ; paires chronologiques
 * à l'intérieur de chaque bloc. Le résultat ne dépend pas de l'ordre des lots.
 */
export function regrouperLignesEnseignantParBloc(etat) {
  const blocs = new Map();
  for (const ligne of etat.lignes) {
    if (!blocs.has(ligne.cleJour)) blocs.set(ligne.cleJour, []);
    blocs.get(ligne.cleJour).push(ligne);
  }
  const premierHorodatage = lignes => {
    let premier = "";
    for (const ligne of lignes) {
      for (const valeur of [ligne.tsArrivee, ligne.tsDepart]) {
        const ts = String(valeur || "");
        if (ts && (!premier || ts < premier)) premier = ts;
      }
    }
    return premier;
  };
  const ordre = [...blocs.keys()].sort((a, b) => {
    const dateA = String(a.split("|")[0] || "");
    const dateB = String(b.split("|")[0] || "");
    if (dateA !== dateB) return dateA < dateB ? -1 : 1;
    const tsA = premierHorodatage(blocs.get(a));
    const tsB = premierHorodatage(blocs.get(b));
    if (tsA !== tsB) return tsA < tsB ? -1 : 1;
    return a.localeCompare(b);
  });
  etat.lignes = [];
  for (const cle of ordre) {
    const lignes = blocs.get(cle);
    lignes.sort((a, b) => {
      const ta = String(a.tsArrivee || a.tsDepart || "");
      const tb = String(b.tsArrivee || b.tsDepart || "");
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    etat.lignes.push(...lignes);
  }
  for (const cle of ordre) recalculerTotalJourneeEnseignant(etat, cle);
  return etat;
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
