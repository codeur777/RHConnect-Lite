/** Configuration initiale du poste et test d'accès au Google Sheet du client. */

import { genererMatricule } from "./crypto";
import { lireMeta, query, type EtapeTransaction } from "./db";
import { etapeLicence, etapeMeta, type LicenceLocale } from "./licence";

export type TypeAppareil = "mobile" | "pc" | "pc-empreinte";

export interface InformationsClasseur {
  spreadsheetId: string;
  sheetName: string;
  typeAppareil: TypeAppareil;
  sheetUrl: string;
  compteService: string;
}

export interface CompteServicePublic {
  compte_service: string;
  colonnes: string[];
  colonnes_synthese?: string[];
  mode_test: boolean;
}

/** Préconfiguration serveur issue de l'import Excel/CSV des codes clients. */
export interface ConfigClient {
  configure: boolean;
  spreadsheet_id: string;
  sheet_name: string;
  type_appareil: TypeAppareil;
}

/** Accepte une URL Google Sheets ou un identifiant brut. */
export function extraireSpreadsheetId(valeur: string): string {
  const texte = valeur.trim();
  const depuisUrl = texte.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (depuisUrl) return depuisUrl[1];
  if (/^[A-Za-z0-9_-]{10,150}$/.test(texte)) return texte;
  return "";
}

/** Informations non secrètes destinées à l'assistant de configuration. */
export async function lireConfigPublique(): Promise<CompteServicePublic> {
  const reponse = await fetch("/api/config/public", { cache: "no-store" });
  if (!reponse.ok) throw new Error("Impossible de lire la configuration publique.");
  return (await reponse.json()) as CompteServicePublic;
}

/** Lit la préconfiguration associée à un code (import Excel/CSV). */
export async function lireConfigClient(code: string): Promise<ConfigClient | null> {
  const reponse = await fetch(`/api/config/client?code=${encodeURIComponent(code)}`, {
    cache: "no-store",
  });
  if (!reponse.ok) return null;
  return (await reponse.json()) as ConfigClient;
}

/** Vérifie réellement l'accès en écriture au classeur via le proxy serveur. */
export async function testerClasseur(
  code: string,
  classeur: InformationsClasseur,
): Promise<{ ok: boolean; message: string }> {
  try {
    const reponse = await fetch("/api/sheets/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        spreadsheet_id: classeur.spreadsheetId,
        sheet_name: classeur.sheetName,
        type_appareil: classeur.typeAppareil,
      }),
    });
    const corps = (await reponse.json().catch(() => ({}))) as {
      erreur?: string;
      detail?: string;
      mode?: string;
    };

    if (!reponse.ok) {
      return {
        ok: false,
        message:
          corps.erreur === "sheet_inaccessible"
            ? `Classeur inaccessible : ${corps.detail || "vérifiez le partage avec le compte de service."}`
            : "Paramètres du classeur invalides.",
      };
    }

    return {
      ok: true,
      message:
        corps.mode === "test-local"
          ? "Classeur de test validé (mode développement)."
          : "Écriture validée ; la ligne d'essai a été supprimée.",
    };
  } catch {
    return { ok: false, message: "Serveur injoignable : impossible de tester le classeur." };
  }
}

export async function estInstalle(): Promise<boolean> {
  const etat = await lireMeta("etat_installation");
  return etat === "installe";
}

export async function compteAdminExiste(): Promise<boolean> {
  const lignes = await query<{ n: number }>("SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'admin'");
  return Number(lignes[0]?.n) > 0;
}

/**
 * Construit l'unique transaction qui rend l'installation définitive.
 * Toutes les écritures (licence, configuration, Admin, meta, journal) sont
 * soit toutes appliquées, soit aucune.
 */
export function etapesInstallation(options: {
  licence: LicenceLocale;
  classeur: InformationsClasseur;
  admin: { id: string; nom: string; prenom: string; email: string; sel: string; hash: string };
  maintenant: string;
}): EtapeTransaction[] {
  const { licence, classeur, admin, maintenant } = options;
  const matricule = genererMatricule();

  const licenceAvecConnexion: LicenceLocale = {
    ...licence,
    derniere_connexion_sheets: maintenant,
  };

  return [
    etapeLicence(licenceAvecConnexion),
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
    {
      sql: `INSERT INTO utilisateurs
              (id, nom, prenom, matricule, email, pass_hash, sel, role, poste_id,
               statut_biometrie, code_activation_hash, actif, cree_le)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', NULL, 'non_enrole', NULL, 1, ?)`,
      bind: [admin.id, admin.nom, admin.prenom, matricule, admin.email, admin.hash, admin.sel, maintenant],
    },
    etapeMeta("etat_installation", "installe"),
    etapeMeta("derniere_connexion_sheets", maintenant),
    etapeMeta("derniere_verification_licence", licence.verifie_le),
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'installation_complete', ?, ?, ?)",
      bind: [
        `${maintenant}-${admin.id}`,
        licence.code,
        `classeur=${classeur.spreadsheetId} · onglet=${classeur.sheetName} · appareil=${classeur.typeAppareil}`,
        maintenant,
      ],
    },
  ];
}
