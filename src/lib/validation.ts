/**
 * Validation Admin des pointages badge.
 *
 * Le pointage a déjà été écrit dans Google Sheets en orange et volontairement
 * exclu de l'onglet « Synthèse ». L'Admin compare la photo de référence de
 * l'employé à la capture du passage, puis :
 *   - valide : la ligne reprend sa couleur normale, le pointage entre dans la
 *     Synthèse et la capture locale est supprimée ;
 *   - rejette : la ligne Sheet et le pointage local sont supprimés, la capture
 *     disparaît et l'action est tracée dans le journal.
 */

import { query, transaction, type EtapeTransaction } from "./db";
import type { Pointage } from "./employes";
import { enTetesInstallation } from "./installation";
import { statutMetier } from "./pointages";

export type ActionValidation = "valider" | "rejeter";

export interface ResultatValidation {
  ok: boolean;
  message: string;
}

interface ReponseValidation {
  ok?: boolean;
  erreur?: string;
  detail?: string;
  mode?: string;
}

function deuxChiffres(valeur: number): string {
  return String(valeur).padStart(2, "0");
}

function dateLocale(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}`;
}

function heureLocale(iso: string): string {
  const date = new Date(iso);
  return `${deuxChiffres(date.getHours())}:${deuxChiffres(date.getMinutes())}`;
}

function minutesHoraire(valeur: string | null): number {
  const [heures, minutes] = String(valeur || "07:30").split(":").map(Number);
  if (!Number.isFinite(heures) || !Number.isFinite(minutes)) return 7 * 60 + 30;
  return heures * 60 + minutes;
}

/** Même charge utile que la synchronisation : nécessaire pour alimenter la Synthèse. */
export function payloadPointage(pointage: Pointage) {
  const date = new Date(pointage.detected_at);
  const retard =
    pointage.type === "arrivee"
      ? Math.max(0, date.getHours() * 60 + date.getMinutes() - minutesHoraire(pointage.heure_arrivee))
      : 0;
  return {
    id: pointage.id,
    horodatage: pointage.detected_at,
    type: pointage.type,
    methode: pointage.methode,
    identite: pointage.identite,
    statut: statutMetier(pointage.type),
    statut_validation: pointage.statut_validation,
    date_local: dateLocale(pointage.detected_at),
    heure_locale: heureLocale(pointage.detected_at),
    matricule: pointage.matricule || "",
    employe: `${pointage.prenom || ""} ${pointage.nom || ""}`.trim(),
    poste: pointage.poste_libelle || "",
    retard_minutes: retard,
  };
}

function etapesLocales(pointage: Pointage, action: ActionValidation): EtapeTransaction[] {
  const maintenant = new Date().toISOString();
  const qui = `${pointage.prenom} ${pointage.nom}`.trim();
  const libelle = `${qui} · ${pointage.type} · ${pointage.methode}`;

  if (action === "valider") {
    return [
      {
        sql: `UPDATE pointages
                 SET statut_validation = 'valide', photo_capture = NULL
               WHERE id = ?`,
        bind: [pointage.id],
      },
      {
        sql: `INSERT INTO journal (id, action, cible, detail, date)
              VALUES (?, 'pointage_valide', ?, ?, ?)`,
        bind: [
          globalThis.crypto.randomUUID(),
          pointage.id,
          `${libelle} · photo de comparaison supprimée`,
          maintenant,
        ],
      },
    ];
  }

  /* Rejet : le pointage disparaît, ainsi que sa notification et sa capture. */
  return [
    { sql: "INSERT OR IGNORE INTO notifications_exclues (id) VALUES (?)", bind: [pointage.id] },
    { sql: "DELETE FROM notifications WHERE id = ?", bind: [pointage.id] },
    { sql: "DELETE FROM pointages WHERE id = ?", bind: [pointage.id] },
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            VALUES (?, 'pointage_rejete', ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        pointage.id,
        `${libelle} · ligne Sheet et capture supprimées`,
        maintenant,
      ],
    },
  ];
}

/**
 * Envoie la décision au serveur puis met à jour la base locale.
 * Aucune suppression locale n'a lieu si le classeur n'a pas confirmé.
 */
export async function traiterPointageAValider(
  pointage: Pointage,
  action: ActionValidation,
): Promise<ResultatValidation> {
  if (pointage.statut_validation !== "a_valider") {
    return { ok: false, message: "Ce pointage n'est pas en attente de validation." };
  }
  if (pointage.statut_sync !== "sync") {
    return {
      ok: false,
      message:
        "Ce pointage n'est pas encore synchronisé : attendez la synchronisation avant de le valider.",
    };
  }

  let reponse: Response;
  try {
    reponse = await fetch("/api/pointages/valider", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await enTetesInstallation()) },
      body: JSON.stringify({
        action,
        pointage: payloadPointage(pointage),
      }),
    });
  } catch (erreur) {
    return {
      ok: false,
      message: `Serveur injoignable : ${erreur instanceof Error ? erreur.message : String(erreur)}`,
    };
  }

  const corps = (await reponse.json().catch(() => ({}))) as ReponseValidation;
  if (!reponse.ok || !corps.ok) {
    const detail = corps.detail || corps.erreur || `HTTP ${reponse.status}`;
    return { ok: false, message: `Validation impossible : ${detail}` };
  }

  try {
    await transaction(etapesLocales(pointage, action));
  } catch (erreur) {
    return {
      ok: false,
      message: `Classeur mis à jour, mais enregistrement local impossible : ${
        erreur instanceof Error ? erreur.message : String(erreur)
      }`,
    };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("rhcl:file-change"));
    window.dispatchEvent(new Event("rhcl:notifications-modifiees"));
  }

  return {
    ok: true,
    message:
      action === "valider"
        ? `Pointage de ${pointage.prenom} ${pointage.nom} validé : ligne normalisée et ajoutée à la Synthèse.`
        : `Pointage de ${pointage.prenom} ${pointage.nom} rejeté : ligne Sheet et capture supprimées.`,
  };
}

/** Pointages badge en attente, pour le compteur de la page Admin. */
export async function compterPointagesAValider(): Promise<number> {
  const lignes = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM pointages WHERE statut_validation = 'a_valider'",
  );
  return Number(lignes[0]?.n) || 0;
}
