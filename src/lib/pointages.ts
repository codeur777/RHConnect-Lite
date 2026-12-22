/** Écriture atomique des pointages vérifiés dans la base locale. */

import { dechiffrerModele } from "./cleBiometrie";
import { query, transaction, type EtapeTransaction } from "./db";
import { verifierAntiTriche } from "./etatPoste";
import { verifierOrdrePointage } from "./ordrePointage";
import { estPhotoValide } from "./photo";

export type TypePointage = "arrivee" | "pause" | "reprise" | "depart";
export type MethodePointage = "visage" | "empreinte" | "badge";
export type StatutValidation = "aucun" | "a_valider" | "valide" | "rejete";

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
 * Pré-vérification (UX) : contrôle l'ordre avant une étape lourde (ex. capture photo badge).
 * La vérification finale reste faite dans enregistrerPointage().
 */
export async function preVerifierPointage(
  utilisateurId: string,
  type: TypePointage,
): Promise<string | null> {
  if (!utilisateurId || !LIBELLES_POINTAGE[type]) return "Pointage invalide.";
  const employes = await query<{
    nom: string;
    prenom: string;
    poste_libelle: string | null;
    poste_mode: string | null;
  }>(
    `SELECT u.nom, u.prenom, p.libelle AS poste_libelle, COALESCE(p.mode, 'standard') AS poste_mode
       FROM utilisateurs u
       LEFT JOIN postes p ON p.id = u.poste_id
      WHERE u.id = ?
      LIMIT 1`,
    [utilisateurId],
  );
  const employe = employes[0];
  if (!employe) return "Employé introuvable.";
  const modeFlexible = employe.poste_mode === "flexible";
  const nomComplet = `${employe.prenom} ${employe.nom}`.trim();
  if (modeFlexible && (type === "pause" || type === "reprise")) {
    return `${nomComplet} ne peut pas enregistrer de ${LIBELLES_POINTAGE[type].toLowerCase()} : son poste « ${employe.poste_libelle?.trim() || "flexible"} » est flexible (arrivée et départ uniquement).`;
  }
  const maintenant = new Date().toISOString();
  const jour = await query<{ type: string }>(
    `SELECT type FROM pointages
      WHERE utilisateur_id = ?
        AND date(detected_at, 'localtime') = date(?, 'localtime')
      ORDER BY detected_at ASC, rowid ASC`,
    [utilisateurId, maintenant],
  );
  const erreurOrdre = verifierOrdrePointage(modeFlexible, jour.map(ligne => ligne.type), type);
  if (erreurOrdre) return erreurOrdre;
  if (!modeFlexible) {
    const doublons = await query<{ id: string }>(
      `SELECT id FROM pointages
        WHERE utilisateur_id = ? AND type = ?
          AND date(detected_at, 'localtime') = date(?, 'localtime')
        LIMIT 1`,
      [utilisateurId, type, maintenant],
    );
    if (doublons.length) {
      return `Vous avez déjà enregistré votre ${LIBELLES_POINTAGE[type].toLowerCase()} aujourd'hui.`;
    }
  }
  return null;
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
  /** Capture obligatoire pour un pointage badge (data URL compressée). */
  photo?: string;
  /** Force le statut ; un pointage badge est toujours « à valider ». */
  statutValidation?: StatutValidation;
}): Promise<ResultatPointage> {
  const { utilisateurId, type, methode } = options;
  if (!utilisateurId || !LIBELLES_POINTAGE[type]) {
    return { ok: false, message: "Pointage invalide." };
  }
  if (methode !== "visage" && methode !== "empreinte" && methode !== "badge") {
    return { ok: false, message: "Méthode de pointage invalide." };
  }

  /* Sécurité anti-prêt de badge : sans capture photo, aucun pointage badge. */
  const photoCapture = methode === "badge" ? options.photo : undefined;
  if (methode === "badge" && !estPhotoValide(photoCapture)) {
    return {
      ok: false,
      message:
        "Photo obligatoire : le pointage avec badge n'est pas enregistré sans la capture de votre photo.",
    };
  }
  const statutValidation: StatutValidation =
    methode === "badge" ? "a_valider" : options.statutValidation === "aucun" || !options.statutValidation
      ? "aucun"
      : options.statutValidation;

  const antiTriche = await verifierAntiTriche();
  if (!antiTriche.ok) return { ok: false, message: antiTriche.message };

  const employes = await query<{
    id: string;
    nom: string;
    prenom: string;
    matricule: string | null;
    actif: number;
    role: string;
    poste_libelle: string | null;
    poste_mode: string | null;
  }>(
    `SELECT u.id, u.nom, u.prenom, u.matricule, u.actif, u.role,
            p.libelle AS poste_libelle, p.mode AS poste_mode
       FROM utilisateurs u
       LEFT JOIN postes p ON p.id = u.poste_id
      WHERE u.id = ?`,
    [utilisateurId],
  );
  const employe = employes[0];
  if (!employe || employe.actif !== 1 || employe.role !== "employe") {
    return { ok: false, message: "Employé introuvable ou inactif." };
  }
  /* Contrôle d'intégrité à l'écriture : les méthodes biométriques exigent la
     modalité réellement enregistrée ET déchiffrable. Le pointage badge, lui,
     repose sur la photo de passage + validation Admin : il ne dépend pas des
     biométries enrôlées. */
  const modalites = await query<{ type: string; modele_chiffre: string; iv: string }>(
    "SELECT type, modele_chiffre, iv FROM biometries WHERE utilisateur_id = ?",
    [utilisateurId],
  );
  const presentes = new Set(modalites.map(ligne => ligne.type));
  let visage = false;
  let empreinte = false;
  for (const ligne of modalites) {
    try {
      await dechiffrerModele(ligne.modele_chiffre, ligne.iv);
    } catch {
      /* Modèle illisible : la modalité n'est pas utilisable. */
      continue;
    }
    if (ligne.type === "visage") visage = true;
    if (ligne.type === "empreinte") empreinte = true;
  }

  const messageIllisible =
    "La biométrie enregistrée ne peut pas être lue sur ce poste. Demandez à l'administrateur de la réinitialiser puis de l'enregistrer à nouveau.";

  if (methode === "visage" && !visage) {
    return {
      ok: false,
      message: presentes.has("visage")
        ? messageIllisible
        : "Aucun visage enregistré pour cet employé.",
    };
  }
  if (methode === "empreinte" && !empreinte) {
    return {
      ok: false,
      message: presentes.has("empreinte")
        ? messageIllisible
        : "Aucune empreinte enregistrée pour cet employé.",
    };
  }

  const matricule = employe.matricule?.trim();
  if (!matricule) {
    return { ok: false, message: "Matricule manquant : contactez l'administrateur." };
  }

  /* Poste flexible (enseignant) : arrivée et départ uniquement, sans pause. */
  const modeFlexible = employe.poste_mode === "flexible";
  const nomComplet = `${employe.prenom} ${employe.nom}`.trim();
  if (modeFlexible && (type === "pause" || type === "reprise")) {
    return {
      ok: false,
      message:
        `${nomComplet} ne peut pas enregistrer de ${LIBELLES_POINTAGE[type].toLowerCase()} : ` +
        `son poste « ${employe.poste_libelle?.trim() || "flexible"} » est flexible ` +
        "(arrivée et départ uniquement).",
    };
  }

  const maintenant = new Date().toISOString();

  /* Contrôle d'ordre : la séquence de la journée doit être respectée
     (arrivée → pause → reprise → départ). Les pointages rejetés par l'Admin
     sont supprimés localement, ils ne bloquent donc pas la suite. */
  const jour = await query<{ type: string }>(
    `SELECT type FROM pointages
      WHERE utilisateur_id = ?
        AND date(detected_at, 'localtime') = date(?, 'localtime')
      ORDER BY detected_at ASC, rowid ASC`,
    [utilisateurId, maintenant],
  );
  const erreurOrdre = verifierOrdrePointage(
    modeFlexible,
    jour.map(ligne => ligne.type),
    type,
  );
  if (erreurOrdre) return { ok: false, message: erreurOrdre };

  /* Un poste standard n'accepte qu'un pointage par type et par jour. Un poste
     flexible autorise plusieurs arrivées et départs dans la même journée. */
  if (!modeFlexible) {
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
  }

  const id = globalThis.crypto.randomUUID();
  const identite = [
    matricule,
    `${employe.prenom} ${employe.nom}`.trim(),
    employe.poste_libelle?.trim() || "SANS-POSTE",
  ].join(" — ");

  const insertion: EtapeTransaction = modeFlexible
    ? {
        sql: `INSERT INTO pointages
                (id, utilisateur_id, type, detected_at, methode, identite,
                 date_max_vue, statut_sync, statut_validation, photo_capture, cree_le)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'en_attente', ?, ?, ?)`,
        bind: [
          id,
          utilisateurId,
          type,
          maintenant,
          methode,
          identite,
          antiTriche.date_max_vue,
          statutValidation,
          photoCapture ?? null,
          maintenant,
        ],
      }
    : {
        /* Insertion conditionnelle : même en cas d'appel concurrent, un seul
           pointage du même type peut être créé pour la journée. */
        sql: `INSERT INTO pointages
                (id, utilisateur_id, type, detected_at, methode, identite,
                 date_max_vue, statut_sync, statut_validation, photo_capture, cree_le)
              SELECT ?, ?, ?, ?, ?, ?, ?, 'en_attente', ?, ?, ?
               WHERE NOT EXISTS (
                 SELECT 1 FROM pointages
                  WHERE utilisateur_id = ? AND type = ?
                    AND date(detected_at, 'localtime') = date(?, 'localtime')
               )`,
        bind: [
          id,
          utilisateurId,
          type,
          maintenant,
          methode,
          identite,
          antiTriche.date_max_vue,
          statutValidation,
          photoCapture ?? null,
          maintenant,
          utilisateurId,
          type,
          maintenant,
        ],
      };

  const etapes: EtapeTransaction[] = [
    insertion,
    {
      sql: `INSERT INTO sync_queue (pointage_id, tentatives, dernier_erreur)
            SELECT ?, 0, ''
             WHERE EXISTS (SELECT 1 FROM pointages WHERE id = ?)`,
      bind: [id, id],
    },
    {
      sql: `INSERT INTO meta (cle, valeur)
            SELECT 'compteur_non_sync', '1'
             WHERE EXISTS (SELECT 1 FROM pointages WHERE id = ?)
            ON CONFLICT(cle) DO UPDATE SET valeur = CAST(CAST(meta.valeur AS INTEGER) + 1 AS TEXT)`,
      bind: [id],
    },
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            SELECT ?, 'pointage_enregistre', ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM pointages WHERE id = ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        utilisateurId,
        `${LIBELLES_POINTAGE[type]} · ${methode} · ${identite}${
          statutValidation === "a_valider" ? " · à valider" : ""
        }`,
        maintenant,
        id,
      ],
    },
  ];

  try {
    await transaction(etapes);
  } catch (erreur) {
    return { ok: false, message: `Écriture locale impossible : ${String(erreur)}` };
  }

  /* La transaction a pu être concurrente : si l'insertion conditionnelle n'a
     rien créé, c'est qu'un autre appel a enregistré ce pointage entre-temps. */
  const creation = await query<{ id: string }>("SELECT id FROM pointages WHERE id = ?", [id]);
  if (!creation.length) {
    return {
      ok: false,
      message: modeFlexible
        ? "Le pointage n'a pas pu être enregistré localement. Réessayez."
        : `Vous avez déjà enregistré votre ${LIBELLES_POINTAGE[type].toLowerCase()} aujourd'hui.`,
    };
  }

  return {
    ok: true,
    message:
      statutValidation === "a_valider"
        ? `${LIBELLES_POINTAGE[type]} enregistré (${methode}) — en attente de validation par l'administrateur.`
        : `${LIBELLES_POINTAGE[type]} enregistré (${methode}).`,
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
