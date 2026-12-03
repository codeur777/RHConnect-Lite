/**
 * Restauration d'une configuration exportée depuis la page Paramètres.
 *
 * Le fichier `.db` remplace la base locale, puis il est contrôlé avant que le
 * poste ne soit de nouveau déclaré installé. Les contrôles vérifient le schéma
 * utile, la configuration Google Sheet, le compte Admin, les compteurs et les
 * incohérences relationnelles. Les modèles biométriques sont signalés comme
 * illisibles lorsqu'ils proviennent d'un autre navigateur : la clé AES locale
 * n'est volontairement jamais exportée.
 */

import { listerEtatsBiometries } from "./biometrie";
import {
  extraireSpreadsheetId,
  type InformationsClasseur,
  type TypeAppareil,
} from "./config";
import { query, transaction } from "./db";
import { etapeMeta } from "./etatPoste";

const TABLES_REQUISES = [
  "meta",
  "configuration",
  "utilisateurs",
  "postes",
  "badges",
  "biometries",
  "pointages",
  "sync_queue",
  "journal",
  "notifications",
  "notifications_exclues",
];

const TYPES_APPAREIL: TypeAppareil[] = ["mobile", "pc", "pc-empreinte"];

export interface ConfigurationRestauree {
  spreadsheetId: string;
  sheetName: string;
  typeAppareil: TypeAppareil;
  sheetUrl: string;
}

export interface CompteursRestauration {
  utilisateurs: number;
  employes: number;
  admins: number;
  postes: number;
  badges: number;
  biometries: number;
  pointages: number;
  enAttente: number;
  enErreur: number;
}

export interface ApercuRestauration {
  configuration: ConfigurationRestauree | null;
  compteurs: CompteursRestauration;
  anomalies: string[];
  avertissements: string[];
  biometriesIllisibles: number;
  biometriesTotales: number;
  conforme: boolean;
}

function messageErreur(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

async function compter(sql: string): Promise<number> {
  const lignes = await query<{ n: number }>(sql);
  return Number(lignes[0]?.n ?? 0);
}

function ajouterSi(anomalies: string[], nombre: number, message: (nombre: number) => string): void {
  if (nombre > 0) anomalies.push(message(nombre));
}

/**
 * Lit la base importée et renvoie un rapport lisible par l'écran de
 * restauration. Aucun contrôle ne modifie les données ni le statut du poste.
 */
export async function inspecterBaseRestauree(): Promise<ApercuRestauration> {
  const anomalies: string[] = [];
  const avertissements: string[] = [];
  const compteurs: CompteursRestauration = {
    utilisateurs: 0,
    employes: 0,
    admins: 0,
    postes: 0,
    badges: 0,
    biometries: 0,
    pointages: 0,
    enAttente: 0,
    enErreur: 0,
  };
  let configuration: ConfigurationRestauree | null = null;
  let biometriesTotales = 0;
  let biometriesIllisibles = 0;

  try {
    const tables = new Set(
      (await query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map(
        ligne => ligne.name,
      ),
    );
    const manquantes = TABLES_REQUISES.filter(table => !tables.has(table));
    if (manquantes.length) {
      anomalies.push(
        `La sauvegarde est incomplète : table(s) manquante(s) ${manquantes.join(", ")}.`,
      );
    }
  } catch (erreur) {
    anomalies.push(`Impossible de lire le schéma de la sauvegarde : ${messageErreur(erreur)}`);
  }

  try {
    const colonnes = new Set(
      (await query<{ name: string }>("PRAGMA table_info(configuration)")).map(ligne => ligne.name),
    );
    const requises = ["spreadsheet_id", "sheet_url", "sheet_name", "type_appareil"];
    const manquantes = requises.filter(colonne => !colonnes.has(colonne));
    if (manquantes.length) {
      anomalies.push(
        `La table de configuration est incompatible : colonne(s) manquante(s) ${manquantes.join(", ")}.`,
      );
    } else {
      const lignes = await query<{
        spreadsheet_id: string;
        sheet_url: string;
        sheet_name: string;
        type_appareil: string;
      }>(
        "SELECT spreadsheet_id, sheet_url, sheet_name, type_appareil FROM configuration WHERE id = 1",
      );
      const ligne = lignes[0];
      if (!ligne) {
        anomalies.push("Aucune configuration Google Sheet n'a été trouvée dans cette sauvegarde.");
      } else {
        const spreadsheetId =
          extraireSpreadsheetId(String(ligne.spreadsheet_id ?? "")) ||
          extraireSpreadsheetId(String(ligne.sheet_url ?? ""));
        const sheetName = String(ligne.sheet_name ?? "").trim();
        const type = String(ligne.type_appareil ?? "");
        const typeValide = TYPES_APPAREIL.includes(type as TypeAppareil);

        if (!spreadsheetId) {
          avertissements.push(
            "Le lien ou l'identifiant du Google Sheet est absent : complétez-le ci-dessous.",
          );
        }
        if (!sheetName) {
          avertissements.push("Le nom de l'onglet Google Sheet est absent : complétez-le ci-dessous.");
        }
        if (!typeValide) {
          avertissements.push(
            "Le type d'appareil enregistré est inconnu : choisissez-en un ci-dessous.",
          );
        }

        configuration = {
          spreadsheetId,
          sheetName,
          typeAppareil: typeValide ? (type as TypeAppareil) : "pc",
          sheetUrl:
            String(ligne.sheet_url ?? "").trim() ||
            (spreadsheetId
              ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
              : ""),
        };
      }
    }
  } catch (erreur) {
    anomalies.push(`Configuration illisible : ${messageErreur(erreur)}`);
  }

  try {
    const compte = (
      await query<{
        utilisateurs: number;
        employes: number;
        admins: number;
        postes: number;
        badges: number;
        biometries: number;
        pointages: number;
        en_attente: number;
        en_erreur: number;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM utilisateurs) AS utilisateurs,
          (SELECT COUNT(*) FROM utilisateurs WHERE role = 'employe') AS employes,
          (SELECT COUNT(*) FROM utilisateurs WHERE role = 'admin' AND actif = 1) AS admins,
          (SELECT COUNT(*) FROM postes) AS postes,
          (SELECT COUNT(*) FROM badges) AS badges,
          (SELECT COUNT(*) FROM biometries) AS biometries,
          (SELECT COUNT(*) FROM pointages) AS pointages,
          (SELECT COUNT(*) FROM pointages WHERE statut_sync = 'en_attente') AS en_attente,
          (SELECT COUNT(*) FROM pointages WHERE statut_sync = 'erreur') AS en_erreur
      `)
    )[0];

    compteurs.utilisateurs = Number(compte?.utilisateurs ?? 0);
    compteurs.employes = Number(compte?.employes ?? 0);
    compteurs.admins = Number(compte?.admins ?? 0);
    compteurs.postes = Number(compte?.postes ?? 0);
    compteurs.badges = Number(compte?.badges ?? 0);
    compteurs.biometries = Number(compte?.biometries ?? 0);
    compteurs.pointages = Number(compte?.pointages ?? 0);
    compteurs.enAttente = Number(compte?.en_attente ?? 0);
    compteurs.enErreur = Number(compte?.en_erreur ?? 0);

    if (compteurs.admins === 0) {
      anomalies.push("Aucun compte Admin actif : la restauration ne pourrait pas être administrée.");
    } else if (compteurs.admins > 1) {
      avertissements.push(
        `${compteurs.admins} comptes Admin actifs sont présents ; seul le premier créé devrait exister.`,
      );
    }

    const adminsSansMotDePasse = await compter(`
      SELECT COUNT(*) AS n
        FROM utilisateurs
       WHERE role = 'admin'
         AND actif = 1
         AND (pass_hash IS NULL OR trim(pass_hash) = '' OR sel IS NULL OR trim(sel) = '')
    `);
    if (adminsSansMotDePasse > 0) {
      anomalies.push("Le compte Admin actif n'a pas de mot de passe exploitable.");
    }
  } catch (erreur) {
    anomalies.push(`Compteurs illisibles : ${messageErreur(erreur)}`);
  }

  /* Contrôles de cohérence relationnelle et de valeurs autorisées. */
  try {
    const orphelins = await query<{ cas: string; n: number }>(`
      SELECT 'pointages' AS cas, COUNT(*) AS n
        FROM pointages p LEFT JOIN utilisateurs u ON u.id = p.utilisateur_id
       WHERE u.id IS NULL
      UNION ALL
      SELECT 'badges', COUNT(*)
        FROM badges b LEFT JOIN utilisateurs u ON u.id = b.utilisateur_id
       WHERE u.id IS NULL
      UNION ALL
      SELECT 'biometries', COUNT(*)
        FROM biometries b LEFT JOIN utilisateurs u ON u.id = b.utilisateur_id
       WHERE u.id IS NULL
      UNION ALL
      SELECT 'file_sync', COUNT(*)
        FROM sync_queue s LEFT JOIN pointages p ON p.id = s.pointage_id
       WHERE p.id IS NULL
      UNION ALL
      SELECT 'postes', COUNT(*)
        FROM utilisateurs u LEFT JOIN postes p ON p.id = u.poste_id
       WHERE u.poste_id IS NOT NULL AND p.id IS NULL
    `);
    for (const ligne of orphelins) {
      if (Number(ligne.n) > 0) {
        const libelle =
          ligne.cas === "pointages"
            ? "pointage(s) rattaché(s) à un employé inexistant"
            : ligne.cas === "badges"
              ? "badge(s) rattaché(s) à un employé inexistant"
              : ligne.cas === "biometries"
                ? "biométrie(s) rattachée(s) à un employé inexistant"
                : ligne.cas === "file_sync"
                  ? "ligne(s) de synchronisation sans pointage"
                  : "employé(s) rattaché(s) à un poste inexistant";
        anomalies.push(`${ligne.n} ${libelle}.`);
      }
    }

    const valeursInvalides = await query<{ cas: string; n: number }>(`
      SELECT 'roles' AS cas, COUNT(*) AS n FROM utilisateurs
       WHERE role NOT IN ('admin', 'employe')
      UNION ALL
      SELECT 'statuts_biometrie', COUNT(*) FROM utilisateurs
       WHERE statut_biometrie NOT IN ('non_enrole', 'enrole')
      UNION ALL
      SELECT 'types_pointage', COUNT(*) FROM pointages
       WHERE type NOT IN ('arrivee', 'pause', 'reprise', 'depart')
      UNION ALL
      SELECT 'statuts_sync', COUNT(*) FROM pointages
       WHERE statut_sync NOT IN ('en_attente', 'sync', 'erreur')
      UNION ALL
      SELECT 'types_biometrie', COUNT(*) FROM biometries
       WHERE type NOT IN ('visage', 'empreinte')
    `);
    for (const ligne of valeursInvalides) {
      if (Number(ligne.n) > 0) {
        const libelle =
          ligne.cas === "roles"
            ? "utilisateur(s) avec un rôle inconnu"
            : ligne.cas === "statuts_biometrie"
              ? "utilisateur(s) avec un statut biométrique inconnu"
              : ligne.cas === "types_pointage"
                ? "pointage(s) avec un type inconnu"
                : ligne.cas === "statuts_sync"
                  ? "pointage(s) avec un statut de synchronisation inconnu"
                  : "biométrie(s) avec un type inconnu";
        anomalies.push(`${ligne.n} ${libelle}.`);
      }
    }

    const doublonsBiometrie = await compter(`
      SELECT COUNT(*) AS n FROM (
        SELECT utilisateur_id, type FROM biometries
         GROUP BY utilisateur_id, type HAVING COUNT(*) > 1
      )
    `);
    if (doublonsBiometrie > 0) {
      anomalies.push(`${doublonsBiometrie} doublon(s) de biométrie pour un même employé.`);
    }

    const doublonsEmail = await compter(`
      SELECT COUNT(*) AS n FROM (
        SELECT lower(trim(email)) FROM utilisateurs
         GROUP BY lower(trim(email)) HAVING COUNT(*) > 1
      )
    `);
    if (doublonsEmail > 0) {
      anomalies.push(`${doublonsEmail} adresse(s) e-mail utilisée(s) plusieurs fois.`);
    }

    const doublonsMatricule = await compter(`
      SELECT COUNT(*) AS n FROM (
        SELECT matricule FROM utilisateurs
         WHERE matricule IS NOT NULL AND trim(matricule) <> ''
         GROUP BY matricule HAVING COUNT(*) > 1
      )
    `);
    if (doublonsMatricule > 0) {
      anomalies.push(`${doublonsMatricule} matricule(s) utilisé(s) plusieurs fois.`);
    }

    const foreignKeys = await query<Record<string, unknown>>("PRAGMA foreign_key_check");
    ajouterSi(anomalies, foreignKeys.length, nombre => `${nombre} liaison(s) étrangère(s) invalide(s).`);
  } catch (erreur) {
    anomalies.push(`Contrôle de cohérence impossible : ${messageErreur(erreur)}`);
  }

  /* Les modèles chiffrés ne sont pas portables : on informe sans bloquer. */
  try {
    const lignes = await query<{ utilisateur_id: string; type: "visage" | "empreinte" }>(
      "SELECT utilisateur_id, type FROM biometries",
    );
    biometriesTotales = lignes.length;
    if (lignes.length) {
      const etats = await listerEtatsBiometries();
      for (const ligne of lignes) {
        const etat = etats[ligne.utilisateur_id];
        const lisible =
          ligne.type === "visage" ? etat?.visageLisible === true : etat?.empreinteLisible === true;
        if (!lisible) biometriesIllisibles += 1;
      }
    }
  } catch (erreur) {
    avertissements.push(
      `La lisibilité des modèles biométriques n'a pas pu être vérifiée : ${messageErreur(erreur)}`,
    );
  }

  if (biometriesIllisibles > 0) {
    avertissements.push(
      `${biometriesIllisibles} modèle(s) biométrique(s) sur ${biometriesTotales} ne peuvent pas être déchiffrés sur ce poste. ` +
        "La clé AES est propre à chaque navigateur : réinitialisez puis ré-enrôlez les employés concernés depuis la liste des employés.",
    );
  }

  return {
    configuration,
    compteurs,
    anomalies,
    avertissements,
    biometriesIllisibles,
    biometriesTotales,
    conforme: anomalies.length === 0,
  };
}

/**
 * Valide définitivement la restauration : enregistre la configuration testée,
 * repasse le poste à « installé » et journalise l'opération.
 */
export async function finaliserRestauration(options: {
  classeur: InformationsClasseur;
  nomFichier: string;
  compteurs: CompteursRestauration;
}): Promise<void> {
  const { classeur, nomFichier, compteurs } = options;
  const maintenant = new Date().toISOString();
  const detail =
    `fichier=${nomFichier} · classeur=${classeur.spreadsheetId} · onglet=${classeur.sheetName}` +
    ` · appareil=${classeur.typeAppareil} · ${compteurs.utilisateurs} utilisateur(s)` +
    ` · ${compteurs.pointages} pointage(s)`;

  await transaction([
    {
      sql: `INSERT INTO configuration
              (id, spreadsheet_id, sheet_url, sheet_name, type_appareil, cree_le)
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              spreadsheet_id = excluded.spreadsheet_id,
              sheet_url = excluded.sheet_url,
              sheet_name = excluded.sheet_name,
              type_appareil = excluded.type_appareil`,
      bind: [
        classeur.spreadsheetId,
        classeur.sheetUrl,
        classeur.sheetName,
        classeur.typeAppareil,
        maintenant,
      ],
    },
    etapeMeta("etat_installation", "installe"),
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            VALUES (?, 'restauration_configuration', ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        classeur.spreadsheetId,
        detail,
        maintenant,
      ],
    },
  ]);
}
