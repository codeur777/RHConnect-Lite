/**
 * Synthèses Employé (postes standards) et Enseignant (postes flexibles) affichées
 * dans l'application web.
 *
 * Module pur (aucun accès base / navigateur) : reproduit exactement les règles de
 * `server/sheets-core.js` (`construireLigneSynthese` et reconstruction enseignant)
 * afin que le tableau affiché corresponde aux onglets du Google Sheet.
 */

export type TypeSynthese = "employe" | "enseignant";

export const COLONNES_SYNTHESE_EMPLOYE = [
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
] as const;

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
] as const;

/** Indices (0-based) fusionnés verticalement par bloc Date + Matricule : A:E et I. */
export const COLONNES_FUSIONNEES_ENSEIGNANT = [0, 1, 2, 3, 4, 8] as const;

export const NON_MARQUE = "Non-marqué";

export interface PointagePourSynthese {
  id: string;
  type: string;
  methode: string;
  detected_at: string;
  matricule: string | null;
  prenom: string;
  nom: string;
  poste_libelle: string | null;
  poste_mode: string | null;
  heure_arrivee: string | null;
  site: string | null;
  statut_validation: string;
  identite?: string | null;
}

export interface LigneSyntheseEmploye {
  cle: string;
  valeurs: string[];
  enRetard: boolean;
}

export interface LigneSyntheseEnseignant {
  id: string;
  cleJour: string;
  valeurs: string[];
  premierDuBloc: boolean;
  tailleBloc: number;
  surlignerArrivee: boolean;
  surlignerDepart: boolean;
}

interface PointageNormalise {
  id: string;
  horodatage: string;
  date_local: string;
  heure_locale: string;
  type: string;
  methode: string;
  identite: string;
  matricule: string;
  employe: string;
  poste: string;
  site: string;
  poste_mode: string;
  retard_minutes: number;
}

const INDEX_HEURE: Record<string, number> = { arrivee: 3, pause: 4, reprise: 5, depart: 6 };
const LIBELLES_TYPE: Record<string, string> = {
  arrivee: "Arrivée",
  pause: "Pause",
  reprise: "Reprise",
  depart: "Départ",
};

/* Horaires de référence utilisés par la synthèse Google Sheets (identiques à server/sheets-core.js). */
const HORAIRE_ARRIVEE_DEFAUT = 7 * 60 + 30;
const HORAIRE_DEBUT_PAUSE = 12 * 60;
const HORAIRE_FIN_PAUSE = 14 * 60;
const HORAIRE_DEPART = 17 * 60 + 30;
const DUREE_PAUSE = HORAIRE_FIN_PAUSE - HORAIRE_DEBUT_PAUSE;

function deuxChiffres(valeur: number): string {
  return String(valeur).padStart(2, "0");
}

function minutesHoraire(valeur: unknown): number | null {
  const correspondance = /^(\d{1,2}):(\d{2})$/.exec(String(valeur ?? "").trim());
  if (!correspondance) return null;
  const heures = Number(correspondance[1]);
  const minutes = Number(correspondance[2]);
  if (heures > 23 || minutes > 59) return null;
  return heures * 60 + minutes;
}

function formatDuree(totalMinutes: number): string {
  const valeur = Math.max(0, Math.round(totalMinutes));
  return `${deuxChiffres(Math.floor(valeur / 60))}:${deuxChiffres(valeur % 60)}`;
}

export function normaliserHeure(valeur: unknown): string {
  const minutes = minutesHoraire(valeur);
  return minutes === null ? "" : formatDuree(minutes);
}

function heuresTravaillees(arrivee: string, depart: string): string {
  const debut = minutesHoraire(arrivee);
  const fin = minutesHoraire(depart);
  if (debut === null || fin === null) return "";
  const duree = fin - debut;
  return duree < 0 ? "" : formatDuree(duree);
}

/** Même conversion locale que `sync.ts` / `validation.ts` lors de l'envoi au Sheet. */
export function dateEtHeureLocales(detectedAt: string): { date_local: string; heure_locale: string } {
  const date = new Date(detectedAt);
  return {
    date_local: `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}`,
    heure_locale: `${deuxChiffres(date.getHours())}:${deuxChiffres(date.getMinutes())}`,
  };
}

/** Même calcul de retard que `sync.ts` (`retardArrivee`) : horaire du poste, 0 si flexible. */
export function retardArriveeMinutes(pointage: PointagePourSynthese): number {
  if (pointage.type !== "arrivee" || pointage.poste_mode === "flexible") return 0;
  const date = new Date(pointage.detected_at);
  const constate = date.getHours() * 60 + date.getMinutes();
  const reference = minutesHoraire(pointage.heure_arrivee || "07:30") ?? HORAIRE_ARRIVEE_DEFAUT;
  return Math.max(0, constate - reference);
}

/** Exclut les badges en attente de validation et les pointages rejetés, comme le Sheet. */
export function estPointageEligibleSynthese(pointage: PointagePourSynthese): boolean {
  return pointage.statut_validation !== "a_valider" && pointage.statut_validation !== "rejete";
}

/**
 * Détermine les types de synthèse réellement présents sur le site :
 * union des modes des postes actifs configurés et des modes des pointages locaux.
 */
export function modesSyntheseDisponibles(
  pointages: PointagePourSynthese[],
  modesPostesActifs: string[] = [],
): { standard: boolean; flexible: boolean } {
  const modes = new Set<string>();
  for (const mode of modesPostesActifs) {
    if (mode) modes.add(mode === "flexible" ? "flexible" : "standard");
  }
  for (const pointage of pointages) {
    if (!estPointageEligibleSynthese(pointage)) continue;
    modes.add(pointage.poste_mode === "flexible" ? "flexible" : "standard");
  }
  return { standard: modes.has("standard"), flexible: modes.has("flexible") };
}

function normaliserPointage(pointage: PointagePourSynthese): PointageNormalise {
  const { date_local, heure_locale } = dateEtHeureLocales(pointage.detected_at);
  const matricule = String(pointage.matricule || "");
  const employe = `${pointage.prenom || ""} ${pointage.nom || ""}`.trim();
  return {
    id: pointage.id,
    horodatage: pointage.detected_at,
    date_local,
    heure_locale,
    type: pointage.type,
    methode: pointage.methode,
    identite: pointage.identite || employe,
    matricule,
    employe,
    poste: String(pointage.poste_libelle || ""),
    site: String(pointage.site || ""),
    poste_mode: pointage.poste_mode === "flexible" ? "flexible" : "standard",
    retard_minutes: retardArriveeMinutes(pointage),
  };
}

function comparerChronologiquement(a: PointageNormalise, b: PointageNormalise): number {
  if (a.horodatage !== b.horodatage) return a.horodatage < b.horodatage ? -1 : 1;
  return a.id.localeCompare(b.id);
}

function cleSyntheseStandard(pointage: PointageNormalise): string {
  return `${pointage.date_local || ""}|${pointage.matricule || pointage.identite || ""}`;
}

/** Portage exact de `construireLigneSynthese` (server/sheets-core.js). */
function construireLigneSyntheseStandard(
  pointage: PointageNormalise,
  existante: string[] = [],
): string[] {
  const ligne = Array.from(
    { length: COLONNES_SYNTHESE_EMPLOYE.length },
    (_, index) => existante[index] ?? "",
  );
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
      (pointage.type === "depart"
        ? pointage.heure_locale > heureActuelle
        : pointage.heure_locale < heureActuelle);
    if (plusRecent) ligne[indexHeure] = pointage.heure_locale;
  }

  const methodes = String(ligne[15] || "");
  const nouvelleMethode = `${LIBELLES_TYPE[pointage.type] || pointage.type} : ${pointage.methode}`;
  if (!methodes.split(";").some(partie => partie.trim() === nouvelleMethode)) {
    ligne[15] = methodes ? `${methodes}; ${nouvelleMethode}` : nouvelleMethode;
  }

  const retardArrivee = pointage.type === "arrivee" ? Math.max(0, Number(pointage.retard_minutes) || 0) : 0;
  ligne[8] = String(Math.max(0, Number(ligne[8]) || 0, retardArrivee));

  const arrivee = minutesHoraire(ligne[3]);
  const debutPause = minutesHoraire(ligne[4]);
  const finPause = minutesHoraire(ligne[5]);
  const depart = minutesHoraire(ligne[6]);

  ligne[9] = debutPause === null ? "" : String(Math.max(0, debutPause - HORAIRE_DEBUT_PAUSE));
  ligne[10] =
    debutPause === null || finPause === null
      ? ""
      : String(Math.max(0, DUREE_PAUSE - (finPause - debutPause)));
  ligne[11] = depart === null ? "" : String(Math.max(0, HORAIRE_DEPART - depart));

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

/** Synthèse Employé : une ligne par employé standard et par jour (17 colonnes). */
export function construireSyntheseEmploye(
  pointages: PointagePourSynthese[],
): LigneSyntheseEmploye[] {
  const standards = pointages
    .filter(p => estPointageEligibleSynthese(p) && p.poste_mode !== "flexible")
    .map(normaliserPointage)
    .sort(comparerChronologiquement);

  const parCle = new Map<string, string[]>();
  for (const pointage of standards) {
    const cle = cleSyntheseStandard(pointage);
    parCle.set(cle, construireLigneSyntheseStandard(pointage, parCle.get(cle)));
  }

  return [...parCle.entries()]
    .map(([cle, valeurs]) => ({
      cle,
      valeurs,
      enRetard: (Number(valeurs[12]) || 0) > 0,
    }))
    .sort(
      (a, b) =>
        b.valeurs[0].localeCompare(a.valeurs[0]) ||
        a.valeurs[1].localeCompare(b.valeurs[1]) ||
        a.cle.localeCompare(b.cle),
    );
}

/* -------------------------------------------------------------------------- */
/*  Synthèse Enseignant : reconstruction par paires signées (port exact A:J).   */
/* -------------------------------------------------------------------------- */

interface LigneEtatEnseignant {
  valeurs: string[];
  cleJour: string;
  idArrivee: string;
  idDepart: string;
  tsArrivee: string;
  tsDepart: string;
  surlignerArrivee: boolean;
  surlignerDepart: boolean;
}

function cleJourEnseignant(date: string, matricule: string): string {
  return `${date || ""}|${matricule || ""}`;
}

function ajouterMethodeEnseignant(ligne: string[], pointage: PointageNormalise): void {
  const methodes = String(ligne[9] || "");
  const nouvelle = `${LIBELLES_TYPE[pointage.type] || pointage.type} : ${pointage.methode}`;
  const connues = new Set(methodes.split(";").map(partie => partie.trim()).filter(Boolean));
  connues.add(nouvelle);
  const ordre = Object.values(LIBELLES_TYPE);
  ligne[9] = [...connues]
    .sort((a, b) => {
      const pa = ordre.findIndex(libelle => a.startsWith(`${libelle} : `));
      const pb = ordre.findIndex(libelle => b.startsWith(`${libelle} : `));
      return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || a.localeCompare(b);
    })
    .join("; ");
}

function recalculerTotalJournee(etatLignes: LigneEtatEnseignant[], cleJour: string): void {
  const concernees = etatLignes.filter(ligne => ligne.cleJour === cleJour);
  if (!concernees.length) return;

  let total = 0;
  for (const ligne of concernees) {
    const minutes = minutesHoraire(ligne.valeurs[7]);
    if (minutes !== null) total += minutes;
  }
  const totalTexte = concernees.some(ligne => minutesHoraire(ligne.valeurs[7]) !== null)
    ? formatDuree(total)
    : "";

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
    ligne.valeurs = [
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
  });
}

function appliquerPointageEnseignant(etatLignes: LigneEtatEnseignant[], pointage: PointageNormalise): void {
  const heure = normaliserHeure(pointage.heure_locale);
  if (!heure) return;

  const date = pointage.date_local || "";
  const matricule = pointage.matricule || pointage.employe || "";
  const identite = pointage.employe || "";
  const poste = pointage.poste || "";
  const site = pointage.site || "";
  const cleJour = cleJourEnseignant(date, matricule);
  const id = pointage.id;
  const ts = pointage.horodatage;

  const correspond = (ligne: LigneEtatEnseignant) => ligne.cleJour === cleJour;
  const actualiserMeta = (ligne: LigneEtatEnseignant) => {
    ligne.valeurs[2] = identite || ligne.valeurs[2];
    ligne.valeurs[3] = poste || ligne.valeurs[3];
    ligne.valeurs[4] = site || ligne.valeurs[4];
  };

  const nouvelleLigne = (): LigneEtatEnseignant => ({
    valeurs: Array.from({ length: COLONNES_SYNTHESE_ENSEIGNANT.length }, () => ""),
    cleJour,
    idArrivee: "",
    idDepart: "",
    tsArrivee: "",
    tsDepart: "",
    surlignerArrivee: false,
    surlignerDepart: false,
  });

  if (pointage.type === "arrivee") {
    if (id) {
      const signee = etatLignes.find(ligne => correspond(ligne) && ligne.idArrivee === id);
      if (signee) {
        actualiserMeta(signee);
        ajouterMethodeEnseignant(signee.valeurs, pointage);
        recalculerTotalJournee(etatLignes, cleJour);
        return;
      }
    }

    if (ts) {
      const enAttente = etatLignes
        .filter(
          ligne =>
            correspond(ligne) &&
            !ligne.idArrivee &&
            ligne.idDepart &&
            String(ligne.tsDepart || "") > ts,
        )
        .sort((a, b) => String(a.tsDepart || "").localeCompare(String(b.tsDepart || "")))[0];
      if (enAttente) {
        enAttente.valeurs[5] = heure;
        enAttente.idArrivee = id;
        enAttente.tsArrivee = ts;
        enAttente.valeurs[7] = heuresTravaillees(heure, enAttente.valeurs[6]);
        enAttente.surlignerArrivee = false;
        actualiserMeta(enAttente);
        ajouterMethodeEnseignant(enAttente.valeurs, pointage);
        recalculerTotalJournee(etatLignes, cleJour);
        return;
      }
    }

    for (const ligne of etatLignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      const debut = String(ligne.tsArrivee || "");
      if (ts && debut && debut >= ts) continue;
      ligne.valeurs[6] = NON_MARQUE;
      ligne.valeurs[7] = "";
      ligne.idDepart = "";
      ligne.tsDepart = "";
      ligne.surlignerDepart = true;
    }

    const creee = nouvelleLigne();
    creee.valeurs[0] = date;
    creee.valeurs[1] = matricule;
    creee.valeurs[2] = identite;
    creee.valeurs[3] = poste;
    creee.valeurs[4] = site;
    creee.valeurs[5] = heure;
    ajouterMethodeEnseignant(creee.valeurs, pointage);
    creee.idArrivee = id;
    creee.tsArrivee = ts;
    etatLignes.push(creee);
  } else if (pointage.type === "depart") {
    if (id) {
      const signee = etatLignes.find(ligne => correspond(ligne) && ligne.idDepart === id);
      if (signee) {
        actualiserMeta(signee);
        ajouterMethodeEnseignant(signee.valeurs, pointage);
        recalculerTotalJournee(etatLignes, cleJour);
        return;
      }
    }

    let ouverte: LigneEtatEnseignant | null = null;
    for (const ligne of etatLignes) {
      if (!correspond(ligne)) continue;
      if (normaliserHeure(ligne.valeurs[6])) continue;
      const debut = String(ligne.tsArrivee || "");
      if (ts && debut && debut > ts) continue;
      if (!ouverte || debut > String(ouverte.tsArrivee || "") || (!debut && String(ouverte.tsArrivee || ""))) {
        ouverte = ligne;
      }
    }

    if (ouverte) {
      ouverte.valeurs[6] = heure;
      ouverte.idDepart = id;
      ouverte.tsDepart = ts;
      ouverte.valeurs[7] = heuresTravaillees(ouverte.valeurs[5], heure);
      ouverte.surlignerDepart = false;
      actualiserMeta(ouverte);
      ajouterMethodeEnseignant(ouverte.valeurs, pointage);
      recalculerTotalJournee(etatLignes, cleJour);
      return;
    }

    const creee = nouvelleLigne();
    creee.valeurs[0] = date;
    creee.valeurs[1] = matricule;
    creee.valeurs[2] = identite;
    creee.valeurs[3] = poste;
    creee.valeurs[4] = site;
    creee.valeurs[5] = NON_MARQUE;
    creee.valeurs[6] = heure;
    creee.valeurs[7] = "";
    ajouterMethodeEnseignant(creee.valeurs, pointage);
    creee.idDepart = id;
    creee.tsDepart = ts;
    creee.surlignerArrivee = true;
    etatLignes.push(creee);
  }

  recalculerTotalJournee(etatLignes, cleJour);
}

/**
 * Synthèse Enseignant : une ligne par paire arrivée/départ (A:J), regroupée en
 * blocs contigus Date + Matricule comme dans l'onglet Google Sheets.
 */
export function construireSyntheseEnseignant(
  pointages: PointagePourSynthese[],
): LigneSyntheseEnseignant[] {
  const flexibles = pointages
    .filter(
      p =>
        estPointageEligibleSynthese(p) &&
        p.poste_mode === "flexible" &&
        (p.type === "arrivee" || p.type === "depart"),
    )
    .map(normaliserPointage)
    .sort(comparerChronologiquement);

  const lignes: LigneEtatEnseignant[] = [];
  for (const pointage of flexibles) appliquerPointageEnseignant(lignes, pointage);

  /* Regroupement en blocs contigus par cleJour (Date + Matricule). */
  const blocs = new Map<string, LigneEtatEnseignant[]>();
  for (const ligne of lignes) {
    const groupe = blocs.get(ligne.cleJour) ?? [];
    groupe.push(ligne);
    blocs.set(ligne.cleJour, groupe);
  }
  const premierHorodatage = (groupe: LigneEtatEnseignant[]) => {
    let premier = "";
    for (const ligne of groupe) {
      for (const valeur of [ligne.tsArrivee, ligne.tsDepart]) {
        if (valeur && (!premier || valeur < premier)) premier = valeur;
      }
    }
    return premier;
  };
  const clesOrdonnees = [...blocs.keys()].sort((a, b) => {
    const dateA = a.split("|")[0] || "";
    const dateB = b.split("|")[0] || "";
    if (dateA !== dateB) return dateA < dateB ? -1 : 1;
    const tsA = premierHorodatage(blocs.get(a) || []);
    const tsB = premierHorodatage(blocs.get(b) || []);
    if (tsA !== tsB) return tsA < tsB ? -1 : 1;
    return a.localeCompare(b);
  });

  const ordonnees: LigneEtatEnseignant[] = [];
  for (const cle of clesOrdonnees) {
    const groupe = blocs.get(cle) || [];
    groupe.sort((a, b) => {
      const ta = a.tsArrivee || a.tsDepart || "";
      const tb = b.tsArrivee || b.tsDepart || "";
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    ordonnees.push(...groupe);
    recalculerTotalJournee(groupe, cle);
  }

  return ordonnees.map((ligne, index) => {
    const premierDuBloc = index === 0 || ordonnees[index - 1].cleJour !== ligne.cleJour;
    let tailleBloc = 1;
    if (premierDuBloc) {
      while (
        index + tailleBloc < ordonnees.length &&
        ordonnees[index + tailleBloc].cleJour === ligne.cleJour
      ) {
        tailleBloc += 1;
      }
    }
    return {
      id: `${ligne.cleJour}|${ligne.idArrivee || ligne.tsArrivee}|${ligne.idDepart || ligne.tsDepart}|${index}`,
      cleJour: ligne.cleJour,
      valeurs: ligne.valeurs,
      premierDuBloc,
      tailleBloc,
      surlignerArrivee: ligne.surlignerArrivee || ligne.valeurs[5] === NON_MARQUE,
      surlignerDepart: ligne.surlignerDepart || ligne.valeurs[6] === NON_MARQUE,
    };
  });
}
