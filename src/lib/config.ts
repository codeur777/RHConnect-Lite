/** Configuration initiale du poste et test d'accès au Google Sheet. */

import { genererMatricule } from "./crypto";
import { lireMeta, query, type EtapeTransaction } from "./db";
import { etapeMeta, etapesEtatInitial } from "./etatPoste";
import { enTetesInstallation } from "./installation";

export type TypeAppareil = "mobile" | "pc" | "pc-empreinte";
export type TypeSociete = "entreprise" | "universite";

export interface InformationsClasseur {
  spreadsheetId: string;
  sheetName: string;
  typeAppareil: TypeAppareil;
  /** Nom du site de l'entreprise (une société peut avoir plusieurs sites). */
  site: string;
  /** Entreprise classique ou université (crée alors le poste Enseignant flexible). */
  typeSociete: TypeSociete;
  sheetUrl: string;
  compteService: string;
}

export interface CompteServicePublic {
  compte_service: string;
  colonnes: string[];
  colonnes_synthese?: string[];
  mode_test: boolean;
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
export async function lireConfigPublique(spreadsheetId = ""): Promise<CompteServicePublic> {
  const url = spreadsheetId
    ? `/api/config/public?spreadsheet_id=${encodeURIComponent(spreadsheetId)}`
    : "/api/config/public";
  const reponse = await fetch(url, { cache: "no-store" });
  if (!reponse.ok) throw new Error("Impossible de lire la configuration publique.");
  return (await reponse.json()) as CompteServicePublic;
}

/** Vérifie réellement l'accès en écriture au classeur via le proxy serveur.
 *  `enregistrer = false` permet de tester sans modifier l'installation en cours. */
export async function testerClasseur(
  classeur: InformationsClasseur,
  enregistrer = true,
): Promise<{ ok: boolean; message: string }> {
  try {
    const reponse = await fetch("/api/sheets/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await enTetesInstallation()) },
      body: JSON.stringify({
        spreadsheet_id: classeur.spreadsheetId,
        sheet_name: classeur.sheetName,
        type_appareil: classeur.typeAppareil,
        enregistrer,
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

/** Met à jour le nom du site sur ce poste (donnée locale uniquement). */
export async function mettreAJourSite(site: string): Promise<string> {
  const propre = site.trim().slice(0, 120);
  const maintenant = new Date().toISOString();
  await query("UPDATE configuration SET site = ? WHERE id = 1", [propre]);
  await query(
    "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'site_modifie', 'configuration', ?, ?)",
    [globalThis.crypto.randomUUID(), `site=${propre || "non_renseigne"}`, maintenant],
  );
  return propre;
}

export async function compteAdminExiste(): Promise<boolean> {
  const lignes = await query<{ n: number }>("SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'admin'");
  return Number(lignes[0]?.n) > 0;
}

export interface ActivationInstallee {
  /** Payload d'activation déjà chiffré en AES-GCM (jamais de code en clair). */
  payloadChiffre: string;
  iv: string;
}

/**
 * Construit l'unique transaction qui rend l'installation définitive.
 * Toutes les écritures (configuration, Admin, activation, meta, journal) sont
 * soit toutes appliquées, soit aucune. Aucun code client n'intervient.
 */
export function etapesInstallation(options: {
  classeur: InformationsClasseur;
  admin: { id: string; nom: string; prenom: string; email: string; sel: string; hash: string };
  maintenant: string;
  activation?: ActivationInstallee;
}): EtapeTransaction[] {
  const { classeur, admin, maintenant, activation } = options;
  const matricule = genererMatricule();
  const site = classeur.site.trim();
  const typeSociete = classeur.typeSociete;

  const etapes: EtapeTransaction[] = [
    {
      sql: `INSERT INTO configuration
              (id, spreadsheet_id, sheet_url, sheet_name, type_appareil, site, type_societe, cree_le)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              spreadsheet_id = excluded.spreadsheet_id,
              sheet_url = excluded.sheet_url,
              sheet_name = excluded.sheet_name,
              type_appareil = excluded.type_appareil,
              site = excluded.site,
              type_societe = excluded.type_societe`,
      bind: [
        classeur.spreadsheetId,
        classeur.sheetUrl,
        classeur.sheetName,
        classeur.typeAppareil,
        site,
        typeSociete,
        maintenant,
      ],
    },
    {
      sql: `INSERT INTO utilisateurs
              (id, nom, prenom, matricule, email, pass_hash, sel, role, poste_id,
               statut_biometrie, actif, cree_le)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', NULL, 'non_enrole', 1, ?)`,
      bind: [admin.id, admin.nom, admin.prenom, matricule, admin.email, admin.hash, admin.sel, maintenant],
    },
  ];

  /* Université : le poste Enseignant (flexible, arrivée/départ sans horaire fixe)
     est créé par défaut pour ne pas bloquer l'enrôlement des enseignants. */
  if (typeSociete === "universite") {
    const idPoste = globalThis.crypto.randomUUID();
    etapes.push({
      sql: `INSERT INTO postes
              (id, libelle, heure_arrivee, debut_pause, fin_pause, heure_depart, mode, actif, cree_le)
            VALUES (?, 'Enseignant', '00:00', '00:00', '00:00', '00:00', 'flexible', 1, ?)
            ON CONFLICT(libelle) DO UPDATE SET mode = 'flexible', actif = 1`,
      bind: [idPoste, maintenant],
    });
    etapes.push({
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'poste_cree', ?, ?, ?)",
      bind: [
        globalThis.crypto.randomUUID(),
        idPoste,
        "Enseignant · flexible (arrivée/départ) · créé automatiquement (université)",
        maintenant,
      ],
    });
  }

  etapes.push(
    etapeMeta("etat_installation", "installe"),
    ...etapesEtatInitial(maintenant),
  );

  /* Activation obligatoire à l'installation : le payload chiffré et le
     drapeau de consommation sont écrits dans la même transaction. */
  if (activation) {
    etapes.push({
      sql: `INSERT INTO activation (id, payload_chiffre, iv, maj_le)
            VALUES (1, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              payload_chiffre = excluded.payload_chiffre,
              iv = excluded.iv,
              maj_le = excluded.maj_le`,
      bind: [activation.payloadChiffre, activation.iv, maintenant],
    });
    etapes.push(etapeMeta("activation_consommation_en_attente", "1"));
  }

  etapes.push({
    sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'installation_complete', ?, ?, ?)",
    bind: [
      `${maintenant}-${admin.id}`,
      classeur.spreadsheetId,
      `classeur=${classeur.spreadsheetId} · onglet=${classeur.sheetName} · site=${site || "non_renseigne"} · societe=${typeSociete}`,
      maintenant,
    ],
  });

  return etapes;
}
