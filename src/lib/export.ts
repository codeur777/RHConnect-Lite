/**
 * Export Excel des pointages réellement enregistrés sur ce poste.
 *
 * Source : base SQLite locale (chaque pointage y est écrit avant synchronisation).
 * Aucune donnée de licence ni code client n'est inclus dans le fichier,
 * ni dans son nom. Toutes les valeurs sont préfixées si elles ressemblent à
 * une formule pour éviter l'interprétation par Excel.
 */

import { Workbook } from "exceljs";
import { query } from "./db";
import { LIBELLES_POINTAGE, statutMetier, type TypePointage } from "./pointages";

export const COLONNES_EXPORT = [
  "Matricule",
  "Employé",
  "Poste",
  "Type",
  "Méthode",
  "Identité",
  "Statut",
  "ID",
  "Synchronisé le",
  "Site",
] as const;

type ValeurCellule = string | number | null | undefined;
export type LigneExport = Record<(typeof COLONNES_EXPORT)[number], ValeurCellule>;

export interface ResultatExport {
  ok: boolean;
  message: string;
  lignes: number;
  source: "local";
}

export function sansFormule(valeur: ValeurCellule): string {
  const texte = String(valeur ?? "");
  return /^[=+\-@]/.test(texte) ? `'${texte}` : texte;
}

interface LignePointage {
  matricule: string | null;
  prenom: string;
  nom: string;
  poste_libelle: string | null;
  type: string;
  methode: string;
  identite: string;
  id: string;
  synced_at: string | null;
  site: string | null;
}

/** Lit les pointages locaux : aucune donnée du code client ne quitte le poste. */
async function lirePointages(): Promise<LigneExport[]> {
  const pointages = await query<LignePointage>(`
    SELECT pt.id, pt.type, pt.methode, pt.identite, pt.detected_at,
           sq.synced_at, u.matricule, u.prenom, u.nom,
           p.libelle AS poste_libelle,
           (SELECT site FROM configuration LIMIT 1) AS site
      FROM pointages pt
      JOIN utilisateurs u ON u.id = pt.utilisateur_id
      LEFT JOIN postes p ON p.id = u.poste_id
      LEFT JOIN sync_queue sq ON sq.pointage_id = pt.id
     ORDER BY pt.detected_at DESC
  `);

  return pointages.map(pointage => ({
    Matricule: String(pointage.matricule || ""),
    "Employé": `${pointage.prenom || ""} ${pointage.nom || ""}`.trim(),
    Poste: String(pointage.poste_libelle || ""),
    Type: LIBELLES_POINTAGE[pointage.type as TypePointage] || String(pointage.type || ""),
    Méthode:
      pointage.methode === "visage"
        ? "Visage"
        : pointage.methode === "empreinte"
          ? "Empreinte"
          : pointage.methode === "badge"
            ? "Badge"
            : String(pointage.methode || ""),
    Identité: String(pointage.identite || ""),
    Statut: statutMetier(String(pointage.type || "")),
    ID: String(pointage.id || ""),
    "Synchronisé le": pointage.synced_at ? String(pointage.synced_at) : "",
    Site: String(pointage.site || ""),
  }));
}

function declencherTelechargement(buffer: ArrayBuffer, nomFichier: string): void {
  const url = URL.createObjectURL(new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const LARGEURS: Record<(typeof COLONNES_EXPORT)[number], number> = {
  Matricule: 26,
  "Employé": 28,
  Poste: 24,
  Type: 12,
  Méthode: 14,
  Identité: 42,
  Statut: 14,
  ID: 38,
  "Synchronisé le": 26,
  Site: 24,
};

/** Génère et télécharge le `.xlsx` des pointages ; retourne un résumé pour l'interface. */
export async function exporterPointagesXlsx(): Promise<ResultatExport> {
  const lignes = await lirePointages();

  const classeur = new Workbook();
  const onglet = classeur.addWorksheet("Pointages");
  onglet.columns = COLONNES_EXPORT.map(cle => ({
    header: cle,
    key: cle,
    width: LARGEURS[cle],
  }));

  onglet.getRow(1).font = { bold: true };
  onglet.getRow(1).alignment = { vertical: "middle" };
  onglet.views = [{ state: "frozen", ySplit: 1 }];

  for (const ligne of lignes) {
    const rangee = onglet.addRow(COLONNES_EXPORT.map(cle => sansFormule(ligne[cle])));
    rangee.eachCell(cellule => {
      cellule.numFmt = "@";
    });
  }

  const buffer = (await classeur.xlsx.writeBuffer()) as ArrayBuffer;
  const date = new Date().toISOString().slice(0, 10);
  declencherTelechargement(buffer, `pointages-${date}.xlsx`);

  return {
    ok: true,
    message: `Export des pointages généré : ${lignes.length} ligne(s).`,
    lignes: lignes.length,
    source: "local",
  };
}
