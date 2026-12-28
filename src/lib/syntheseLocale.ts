/** Lecture des données locales nécessaires aux synthèses Employé / Enseignant. */

import { query } from "./db";
import type { PointagePourSynthese } from "./synthese";

export interface DonneesSyntheseLocale {
  site: string;
  typeSociete: string;
  modesPostesActifs: string[];
  pointages: PointagePourSynthese[];
}

/**
 * Tous les pointages locaux de ce poste (pas seulement les 100 derniers), hors
 * badges « À valider » et rejetés, plus les modes des postes actifs du site.
 */
export async function chargerDonneesSyntheseLocale(): Promise<DonneesSyntheseLocale> {
  const [configs, modes, pointages] = await Promise.all([
    query<{ site: string | null; type_societe: string | null }>(
      "SELECT site, type_societe FROM configuration LIMIT 1",
    ),
    query<{ mode: string }>(
      "SELECT DISTINCT COALESCE(mode, 'standard') AS mode FROM postes WHERE actif = 1",
    ),
    query<PointagePourSynthese>(`
      SELECT pt.id, pt.type, pt.methode, pt.detected_at, pt.identite, pt.statut_validation,
             u.matricule, u.prenom, u.nom,
             p.libelle AS poste_libelle, p.heure_arrivee,
             COALESCE(p.mode, 'standard') AS poste_mode,
             (SELECT site FROM configuration LIMIT 1) AS site
        FROM pointages pt
        JOIN utilisateurs u ON u.id = pt.utilisateur_id
        LEFT JOIN postes p ON p.id = u.poste_id
       WHERE pt.statut_validation NOT IN ('a_valider', 'rejete')
       ORDER BY pt.detected_at ASC, pt.id ASC
    `),
  ]);

  return {
    site: String(configs[0]?.site || "").trim(),
    typeSociete: String(configs[0]?.type_societe || "").trim(),
    modesPostesActifs: modes.map(ligne => ligne.mode),
    pointages,
  };
}
