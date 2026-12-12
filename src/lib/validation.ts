/**
 * Validation Admin des pointages badge.
 *
 * La décision est appliquée immédiatement dans la base locale, puis mise en
 * file (`validation_queue`) : elle est transmise au Google Sheet dès que la
 * synchronisation redevient possible, même si l'Admin travaille hors connexion.
 *
 * Le pointage a déjà été (ou sera) écrit en orange et volontairement exclu de
 * l'onglet « Synthèse ». L'Admin compare la photo de référence de l'employé à
 * la capture du passage, puis :
 *   - valide : la ligne reprend sa couleur normale, le pointage entre dans la
 *     Synthèse et la capture locale est supprimée ;
 *   - rejette : la ligne Sheet et le pointage local sont supprimés, la capture
 *     disparaît et l'action est tracée dans le journal.
 */

import { transaction, type EtapeTransaction } from "./db";
import type { Pointage } from "./employes";
import { etapeDecrementerFile } from "./etatPoste";
import { statutMetier } from "./pointages";
import { synchroniserMaintenant } from "./sync";

export type ActionValidation = "valider" | "rejeter";

export interface ResultatValidation {
  ok: boolean;
  message: string;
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
  const flexible = pointage.poste_mode === "flexible";
  const retard =
    pointage.type === "arrivee" && !flexible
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
    site: pointage.site || "",
    poste_mode: flexible ? "flexible" : "standard",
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

  /* Rejet : le pointage disparaît, ainsi que sa notification et sa capture.
     La ligne de synchronisation est retirée pour qu'un pointage jamais écrit
     dans le classeur n'y apparaisse pas après coup. */
  return [
    { sql: "DELETE FROM sync_queue WHERE pointage_id = ?", bind: [pointage.id] },
    { sql: "INSERT OR IGNORE INTO notifications_exclues (id) VALUES (?)", bind: [pointage.id] },
    { sql: "DELETE FROM notifications WHERE id = ?", bind: [pointage.id] },
    { sql: "DELETE FROM pointages WHERE id = ?", bind: [pointage.id] },
    /* Un pointage jamais synchronisé ne libérera pas le compteur via un envoi
       réussi : il faut le décrémenter ici pour ne pas saturer la file locale. */
    ...(pointage.statut_sync !== "sync" ? [etapeDecrementerFile()] : []),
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
 * Mise en file de la décision distante. La charge utile est figée ici : un rejet
 * supprime le pointage local, il faut donc conserver de quoi rejouer l'appel.
 */
function etapesMiseEnFile(
  pointage: Pointage,
  action: ActionValidation,
  dejaSynchronise: boolean,
): EtapeTransaction {
  return {
    sql: `INSERT INTO validation_queue
            (pointage_id, action, payload, pointage_sync, cree_le)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(pointage_id) DO UPDATE SET
            action = excluded.action,
            payload = excluded.payload,
            pointage_sync = excluded.pointage_sync,
            tentatives = 0,
            dernier_erreur = '',
            prochaine_tentative = NULL,
            envoye_le = NULL`,
    bind: [
      pointage.id,
      action,
      JSON.stringify(payloadPointage(pointage)),
      dejaSynchronise ? 1 : 0,
      new Date().toISOString(),
    ],
  };
}

/**
 * Applique la décision localement puis la met en file pour le Google Sheet.
 * Aucun appel réseau n'est attendu : la synchronisation est déclenchée en
 * arrière-plan si le navigateur se croit en ligne, sinon elle partira au retour
 * du réseau (lancement, événement `online`, minuteur ou bouton manuel).
 */
export async function traiterPointageAValider(
  pointage: Pointage,
  action: ActionValidation,
): Promise<ResultatValidation> {
  if (pointage.statut_validation !== "a_valider") {
    return { ok: false, message: "Ce pointage n'est pas en attente de validation." };
  }

  const dejaSynchronise = pointage.statut_sync === "sync";

  try {
    await transaction([
      etapesMiseEnFile(pointage, action, dejaSynchronise),
      ...etapesLocales(pointage, action),
    ]);
  } catch (erreur) {
    return {
      ok: false,
      message: `Enregistrement local impossible : ${
        erreur instanceof Error ? erreur.message : String(erreur)
      }`,
    };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("rhcl:file-change"));
    window.dispatchEvent(new Event("rhcl:notifications-modifiees"));
  }

  if (typeof navigator === "undefined" || navigator.onLine) {
    void synchroniserMaintenant({ declencheur: "validation" }).catch(() => undefined);
  }

  return {
    ok: true,
    message:
      action === "valider"
        ? `Pointage de ${pointage.prenom} ${pointage.nom} validé sur ce poste. La ligne du Google Sheet sera normalisée automatiquement.`
        : `Pointage de ${pointage.prenom} ${pointage.nom} rejeté sur ce poste. La ligne du Google Sheet sera supprimée automatiquement.`,
  };
}
