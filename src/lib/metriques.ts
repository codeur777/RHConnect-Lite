/** Métriques de présence calculées à partir des pointages locaux réels. */

import { query } from "./db";

export type Periode = "jour" | "semaine" | "mois" | "sixMois" | "an";
export type Granularite = "jour" | "mois";

export const PERIODES: Array<{
  cle: Periode;
  libelle: string;
  jours: number;
  granularite: Granularite;
}> = [
  { cle: "jour", libelle: "Aujourd'hui", jours: 0, granularite: "jour" },
  { cle: "semaine", libelle: "7 jours", jours: 6, granularite: "jour" },
  { cle: "mois", libelle: "1 mois", jours: 29, granularite: "jour" },
  { cle: "sixMois", libelle: "6 mois", jours: 181, granularite: "mois" },
  { cle: "an", libelle: "1 an", jours: 364, granularite: "mois" },
];

interface LignePointage {
  id: string;
  utilisateur_id: string;
  nom: string;
  prenom: string;
  type: string;
  detected_at: string;
  methode: string;
  heure_arrivee: string;
  fin_pause: string;
}

export interface SerieJour {
  libelle: string;
  arrivees: number;
  pauses: number;
  reprises: number;
  departs: number;
}

export interface Retard {
  prenom: string;
  nom: string;
  type: "arrivee" | "reprise";
  heure: string;
  attendu: string;
  date: string;
}

export interface Metriques {
  periode: Periode;
  debut: string;
  fin: string;
  effectif: number;
  presents: number;
  enPause: number;
  partis: number;
  nonPointes: number;
  arriveesAujourdhui: number;
  retardsAujourdhui: number;
  totalPointages: number;
  ponctualite: number;
  series: SerieJour[];
  methodes: { visage: number; empreinte: number; badge: number };
  retards: Retard[];
}

function debutDuJour(date: Date): Date {
  const copie = new Date(date);
  copie.setHours(0, 0, 0, 0);
  return copie;
}

function debutDePeriode(periode: Periode, maintenant: Date): Date {
  const configuration = PERIODES.find(item => item.cle === periode) ?? PERIODES[1];
  const debut = debutDuJour(maintenant);
  debut.setDate(debut.getDate() - configuration.jours);
  return debut;
}

function minutesDepuisMinuit(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

function minutesHeure(heure: string): number {
  const correspondance = heure.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!correspondance) return 0;
  return Number(correspondance[1]) * 60 + Number(correspondance[2]);
}

function heureAttendue(ligne: LignePointage): string {
  return ligne.type === "reprise" ? ligne.fin_pause : ligne.heure_arrivee;
}

function estEnRetard(ligne: LignePointage): boolean {
  if (ligne.type !== "arrivee" && ligne.type !== "reprise") return false;
  return minutesDepuisMinuit(new Date(ligne.detected_at)) > minutesHeure(heureAttendue(ligne));
}

function cleJour(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function cleMois(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function libelleJour(date: Date): string {
  return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

function libelleMois(date: Date): string {
  return date.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" });
}

function initialiserSeries(periode: Periode, debut: Date, fin: Date): { series: SerieJour[]; cle: (date: Date) => string } {
  const configuration = PERIODES.find(item => item.cle === periode) ?? PERIODES[1];
  const series: SerieJour[] = [];
  if (configuration.granularite === "jour") {
    const curseur = new Date(debut);
    while (curseur <= fin && series.length < 400) {
      series.push({
        libelle: libelleJour(curseur),
        arrivees: 0,
        pauses: 0,
        reprises: 0,
        departs: 0,
      });
      curseur.setDate(curseur.getDate() + 1);
    }
    return { series, cle: cleJour };
  }

  const curseur = new Date(debut.getFullYear(), debut.getMonth(), 1);
  while (curseur <= fin && series.length < 24) {
    series.push({
      libelle: libelleMois(curseur),
      arrivees: 0,
      pauses: 0,
      reprises: 0,
      departs: 0,
    });
    curseur.setMonth(curseur.getMonth() + 1);
  }
  return { series, cle: cleMois };
}

/** Charge toutes les données nécessaires au tableau de bord en deux lectures. */
export async function chargerMetriques(periode: Periode): Promise<Metriques> {
  const maintenant = new Date();
  const debut = debutDePeriode(periode, maintenant);
  const configuration = PERIODES.find(item => item.cle === periode) ?? PERIODES[1];

  const [lignes, effectifs] = await Promise.all([
    query<LignePointage>(
      `SELECT pt.id, pt.utilisateur_id, u.nom, u.prenom, pt.type, pt.detected_at, pt.methode,
              COALESCE(p.heure_arrivee, '07:30') AS heure_arrivee,
              COALESCE(p.fin_pause, '14:00') AS fin_pause
         FROM pointages pt
         JOIN utilisateurs u ON u.id = pt.utilisateur_id
         LEFT JOIN postes p ON p.id = u.poste_id
        WHERE pt.detected_at >= ?
        ORDER BY pt.detected_at DESC`,
      [debut.toISOString()],
    ),
    query<{ n: number }>("SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'employe' AND actif = 1"),
  ]);

  const { series, cle } = initialiserSeries(periode, debut, maintenant);
  const indexSeries = new Map(series.map((serie, index) => [serie.libelle, index]));
  // La clé de regroupement est recalculée à partir de la date de chaque pointage.
  const cleParLibelle = new Map<string, string>();
  if (configuration.granularite === "jour") {
    const curseur = new Date(debut);
    let index = 0;
    while (index < series.length) {
      cleParLibelle.set(cleJour(curseur), series[index].libelle);
      curseur.setDate(curseur.getDate() + 1);
      index += 1;
    }
  } else {
    const curseur = new Date(debut.getFullYear(), debut.getMonth(), 1);
    let index = 0;
    while (index < series.length) {
      cleParLibelle.set(cleMois(curseur), series[index].libelle);
      curseur.setMonth(curseur.getMonth() + 1);
      index += 1;
    }
  }

  const methodes = { visage: 0, empreinte: 0, badge: 0 };
  const retards: Retard[] = [];
  let presentations = 0;
  let enRetard = 0;
  let arriveesAujourdhui = 0;
  let retardsAujourdhui = 0;

  const debutAujourdhui = debutDuJour(maintenant).getTime();
  const dernierTypeParEmploye = new Map<string, string>();

  for (const ligne of lignes) {
    const date = new Date(ligne.detected_at);
    const libelle = cleParLibelle.get(cle(date));
    const position = libelle ? indexSeries.get(libelle) : undefined;
    if (position !== undefined) {
      if (ligne.type === "arrivee") series[position].arrivees += 1;
      else if (ligne.type === "pause") series[position].pauses += 1;
      else if (ligne.type === "reprise") series[position].reprises += 1;
      else if (ligne.type === "depart") series[position].departs += 1;
    }

    if (
      ligne.methode === "visage" ||
      ligne.methode === "empreinte" ||
      ligne.methode === "badge"
    ) {
      methodes[ligne.methode] += 1;
    }

    if (estEnRetard(ligne)) {
      enRetard += 1;
      if (date.getTime() >= debutAujourdhui) retardsAujourdhui += 1;
      if (retards.length < 10) {
        retards.push({
          prenom: ligne.prenom,
          nom: ligne.nom,
          type: ligne.type as "arrivee" | "reprise",
          heure: date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
          attendu: heureAttendue(ligne),
          date: libelleJour(date),
        });
      }
    }
    if (ligne.type === "arrivee" || ligne.type === "reprise") presentations += 1;

    if (date.getTime() >= debutAujourdhui && !dernierTypeParEmploye.has(ligne.utilisateur_id)) {
      dernierTypeParEmploye.set(ligne.utilisateur_id, ligne.type);
      if (ligne.type === "arrivee") arriveesAujourdhui += 1;
    }
  }

  let presents = 0;
  let enPause = 0;
  let partis = 0;
  for (const type of dernierTypeParEmploye.values()) {
    if (type === "arrivee" || type === "reprise") presents += 1;
    else if (type === "pause") enPause += 1;
    else if (type === "depart") partis += 1;
  }

  const effectif = Number(effectifs[0]?.n ?? 0);

  return {
    periode,
    debut: debut.toISOString(),
    fin: maintenant.toISOString(),
    effectif,
    presents,
    enPause,
    partis,
    nonPointes: Math.max(0, effectif - presents - enPause - partis),
    arriveesAujourdhui,
    retardsAujourdhui,
    totalPointages: lignes.length,
    ponctualite: presentations ? Math.round(((presentations - enRetard) / presentations) * 100) : 100,
    series,
    methodes,
    retards,
  };
}
