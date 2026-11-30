/** Écriture atomique des pointages vérifiés dans la base locale. */

import { query, transaction, type EtapeTransaction } from "./db";
import { etapeIncrementerFile, verifierAntiTriche } from "./etatPoste";

export type TypePointage = "arrivee" | "pause" | "reprise" | "depart";
export type MethodePointage = "visage" | "empreinte" | "badge";

export const LIBELLES_POINTAGE: Record<TypePointage, string> = {
  arrivee: "Arrivée",
  pause: "Pause",
  reprise: "Reprise",
  depart: "Départ",
};

/**
 * Statut métier écrit dans la colonne F du Google Sheet et de l'export Excel.
 * Le statut de synchronisation reste local (`statut_sync`) et se lit dans la
 * colonne H « Synchronisé le ».
 */
export function statutMetier(type: string): string {
  switch (type) {
    case "arrivee":
    case "reprise":
      return "present";
    case "pause":
      return "en_pause";
    case "depart":
      return "absent";
    default:
      return "";
  }
}

export interface PointageCree {
  id: string;
  type: TypePointage;
  methode: MethodePointage;
  identite: string;
  detected_at: string;
  date_max_vue: string;
}

export interface ResultatPointage {
  ok: boolean;
  message: string;
  pointage?: PointageCree;
}

/**
 * Un seul pointage = une seule transaction SQLite : ligne `pointages`, file
 * `sync_queue`, compteur anti-triche et journal d'audit. Aucune écriture si le
 * contrôle anti-triche échoue.
 */
export async function enregistrerPointage(options: {
  utilisateurId: string;
  type: TypePointage;
  methode: MethodePointage;
}): Promise<ResultatPointage> {
  const { utilisateurId, type, methode } = options;
  if (!utilisateurId || !LIBELLES_POINTAGE[type]) {
    return { ok: false, message: "Pointage invalide." };
  }
  if (methode !== "visage" && methode !== "empreinte" && methode !== "badge") {
    return { ok: false, message: "Méthode de pointage invalide." };
  }

  const antiTriche = await verifierAntiTriche();
  if (!antiTriche.ok) return { ok: false, message: antiTriche.message };

  const employes = await query<{
    id: string;
    nom: string;
    prenom: string;
    matricule: string | null;
    actif: number;
    role: string;
    statut_biometrie: string;
    poste_libelle: string | null;
  }>(
    `SELECT u.id, u.nom, u.prenom, u.matricule, u.actif, u.role,
            u.statut_biometrie, p.libelle AS poste_libelle
       FROM utilisateurs u
       LEFT JOIN postes p ON p.id = u.poste_id
      WHERE u.id = ?`,
    [utilisateurId],
  );
  const employe = employes[0];
  if (!employe || employe.actif !== 1 || employe.role !== "employe") {
    return { ok: false, message: "Employé introuvable ou inactif." };
  }
  if (employe.statut_biometrie !== "enrole") {
    return { ok: false, message: "Enrôlement biométrique obligatoire avant le premier pointage." };
  }

  /* Le badge seul n'est accepté que si LES DEUX modalités sont réellement
     enregistrées dans la base. Le contrôle est fait ici, côté écriture, pour
     qu'aucun écran ni aucun appel direct ne puisse le contourner. */
  if (methode === "badge") {
    const modalites = await query<{ type: string }>(
      "SELECT DISTINCT type FROM biometries WHERE utilisateur_id = ?",
      [utilisateurId],
    );
    const visage = modalites.some(ligne => ligne.type === "visage");
    const empreinte = modalites.some(ligne => ligne.type === "empreinte");
    if (!visage || !empreinte) {
      return {
        ok: false,
        message: "Badge seul refusé : le visage ET l'empreinte doivent être enregistrés.",
      };
    }
  }

  const matricule = employe.matricule?.trim();
  if (!matricule) {
    return { ok: false, message: "Matricule manquant : contactez l'administrateur." };
  }

  const maintenant = new Date().toISOString();

  /* Un même type ne peut être enregistré qu'une fois par jour et par employé. */
  const doublons = await query<{ id: string }>(
    `SELECT id FROM pointages
      WHERE utilisateur_id = ? AND type = ?
        AND date(detected_at, 'localtime') = date(?, 'localtime')
      LIMIT 1`,
    [utilisateurId, type, maintenant],
  );
  if (doublons.length) {
    return {
      ok: false,
      message: `Vous avez déjà enregistré votre ${LIBELLES_POINTAGE[type].toLowerCase()} aujourd'hui.`,
    };
  }

  const id = globalThis.crypto.randomUUID();
  const identite = [
    matricule,
    `${employe.prenom} ${employe.nom}`.trim(),
    employe.poste_libelle?.trim() || "SANS-POSTE",
  ].join(" — ");

  const etapes: EtapeTransaction[] = [
    {
      sql: `INSERT INTO pointages
              (id, utilisateur_id, type, detected_at, methode, identite,
               date_max_vue, statut_sync, cree_le)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'en_attente', ?)`,
      bind: [id, utilisateurId, type, maintenant, methode, identite, antiTriche.date_max_vue, maintenant],
    },
    {
      sql: "INSERT INTO sync_queue (pointage_id, tentatives, dernier_erreur) VALUES (?, 0, '')",
      bind: [id],
    },
    etapeIncrementerFile(),
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            VALUES (?, 'pointage_enregistre', ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        utilisateurId,
        `${LIBELLES_POINTAGE[type]} · ${methode} · ${identite}`,
        maintenant,
      ],
    },
  ];

  try {
    await transaction(etapes);
  } catch (erreur) {
    return { ok: false, message: `Écriture locale impossible : ${String(erreur)}` };
  }

  return {
    ok: true,
    message: `${LIBELLES_POINTAGE[type]} enregistré (${methode}).`,
    pointage: {
      id,
      type,
      methode,
      identite,
      detected_at: maintenant,
      date_max_vue: antiTriche.date_max_vue,
    },
  };
}
