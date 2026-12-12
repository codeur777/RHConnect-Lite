/** Gestion locale des postes, des employés et de leurs badges QR. */

import { exigerQuotaDisponible } from "./activation";
import { listerEtatsBiometries } from "./biometrie";
import { empreinteSha256, genererMatricule, octetsAleatoiresBase64url } from "./crypto";
import { journaliser, query, run, transaction } from "./db";
import { estPhotoValide } from "./photo";

/** Horaires applicables à un poste : utilisés pour détecter les retards. */
export interface HorairesPoste {
  heure_arrivee: string;
  debut_pause: string;
  fin_pause: string;
  heure_depart: string;
}

export type ModePoste = "standard" | "flexible";

export const HORAIRES_DEFAUT: HorairesPoste = {
  heure_arrivee: "07:30",
  debut_pause: "12:00",
  fin_pause: "14:00",
  heure_depart: "17:30",
};

/** Valeurs neutres pour un poste flexible (pas d'horaire fixe, pas de pause). */
export const HORAIRES_FLEXIBLE: HorairesPoste = {
  heure_arrivee: "00:00",
  debut_pause: "00:00",
  fin_pause: "00:00",
  heure_depart: "00:00",
};

export interface Poste extends HorairesPoste {
  id: string;
  libelle: string;
  /** `standard` = horaires fixes + pause ; `flexible` = arrivée/départ sans horaire. */
  mode: ModePoste;
  actif: number;
  cree_le: string;
  employes_actifs: number;
}

export interface Employe {
  id: string;
  nom: string;
  prenom: string;
  matricule: string | null;
  email: string;
  photo: string | null;
  poste_id: string | null;
  poste_libelle: string | null;
  statut_biometrie: "non_enrole" | "enrole";
  visage_enregistre: number;
  empreinte_enregistre: number;
  visage_lisible: number;
  empreinte_lisible: number;
  actif: number;
  cree_le: string;
  payload_qr: string | null;
  badge_present: number;
}

export interface Pointage {
  id: string;
  nom: string;
  prenom: string;
  matricule: string | null;
  poste_libelle: string | null;
  heure_arrivee: string | null;
  poste_mode: ModePoste;
  site: string | null;
  type: string;
  detected_at: string;
  methode: string;
  identite: string;
  statut_sync: string;
  statut_validation: "aucun" | "a_valider" | "valide" | "rejete";
  photo_capture: string | null;
  photo_employe: string | null;
  sheet_ligne_id: number | null;
  synced_at: string | null;
  tentatives: number;
  dernier_erreur: string;
}

export interface NouvelEmploye {
  nom: string;
  prenom: string;
  email: string;
  posteId: string | null;
  /** Photo de référence obligatoire (data URL JPEG/PNG compressée). */
  photo: string;
}

export interface ResultatCreationEmploye {
  id: string;
  nom: string;
  prenom: string;
  matricule: string;
  email: string;
  /** Charge QR `RHCL:<jeton>` ; le jeton n'est stocké que haché. */
  payloadQr: string;
}

function emailValide(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Liste des postes, avec le nombre d'employés actifs rattachés. */
export async function listerPostes(): Promise<Poste[]> {
  return query<Poste>(`
    SELECT p.id, p.libelle, p.mode, p.actif, p.cree_le,
           p.heure_arrivee, p.debut_pause, p.fin_pause, p.heure_depart,
           (SELECT COUNT(*) FROM utilisateurs u
             WHERE u.poste_id = p.id AND u.actif = 1 AND u.role = 'employe') AS employes_actifs
      FROM postes p
     ORDER BY p.libelle COLLATE NOCASE
  `);
}

/** Valide une heure au format HH:MM. */
function validerHeure(cle: keyof HorairesPoste, valeur: string): string | null {
  const noms: Record<keyof HorairesPoste, string> = {
    heure_arrivee: "Heure d'arrivée",
    debut_pause: "Début de pause",
    fin_pause: "Fin de pause",
    heure_depart: "Heure de départ",
  };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(valeur)) {
    return `${noms[cle]} : saisissez une heure valide (HH:MM).`;
  }
  return null;
}

/** Valide les horaires selon le mode du poste. */
export function validerHoraires(horaires: HorairesPoste, mode: ModePoste = "standard"): string | null {
  if (mode === "flexible") {
    for (const cle of ["heure_arrivee", "heure_depart"] as const) {
      const erreur = validerHeure(cle, horaires[cle]);
      if (erreur) return erreur;
    }
    return null;
  }
  for (const cle of ["heure_arrivee", "debut_pause", "fin_pause", "heure_depart"] as const) {
    const erreur = validerHeure(cle, horaires[cle]);
    if (erreur) return erreur;
  }
  if (horaires.heure_arrivee >= horaires.debut_pause) {
    return "L'arrivée doit précéder le début de pause.";
  }
  if (horaires.debut_pause >= horaires.fin_pause) {
    return "La fin de pause doit être postérieure à son début.";
  }
  if (horaires.fin_pause >= horaires.heure_depart) {
    return "Le départ doit être postérieur à la fin de pause.";
  }
  return null;
}

export async function creerPoste(
  libelleBrut: string,
  horaires: HorairesPoste = HORAIRES_DEFAUT,
  mode: ModePoste = "standard",
): Promise<string> {
  const libelle = libelleBrut.trim();
  if (libelle.length < 2 || libelle.length > 60) {
    throw new Error("Le libellé du poste doit contenir entre 2 et 60 caractères.");
  }
  const erreurHoraires = validerHoraires(horaires, mode);
  if (erreurHoraires) throw new Error(erreurHoraires);

  const id = globalThis.crypto.randomUUID();
  try {
    await run(
      `INSERT INTO postes
         (id, libelle, heure_arrivee, debut_pause, fin_pause, heure_depart, mode, actif, cree_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        id,
        libelle,
        horaires.heure_arrivee,
        horaires.debut_pause,
        horaires.fin_pause,
        horaires.heure_depart,
        mode,
        new Date().toISOString(),
      ],
    );
  } catch {
    throw new Error("Un poste portant ce nom existe déjà.");
  }
  await journaliser(
    "poste_cree",
    id,
    mode === "flexible"
      ? `${libelle} · flexible (arrivée/départ)`
      : `${libelle} · ${horaires.heure_arrivee}/${horaires.debut_pause}-${horaires.fin_pause}/${horaires.heure_depart}`,
  );
  return id;
}

export interface ModificationsPoste extends HorairesPoste {
  libelle: string;
  mode: ModePoste;
}

/** Met à jour le libellé, le mode et les horaires d'un poste. */
export async function modifierPoste(id: string, donnees: ModificationsPoste): Promise<void> {
  const postes = await query<{ libelle: string }>("SELECT libelle FROM postes WHERE id = ?", [id]);
  if (!postes.length) throw new Error("Poste introuvable.");
  const libelle = donnees.libelle.trim();
  if (libelle.length < 2 || libelle.length > 60) {
    throw new Error("Le libellé du poste doit contenir entre 2 et 60 caractères.");
  }
  const mode = donnees.mode === "flexible" ? "flexible" : "standard";
  const horaires: HorairesPoste = {
    heure_arrivee: donnees.heure_arrivee,
    debut_pause: donnees.debut_pause,
    fin_pause: donnees.fin_pause,
    heure_depart: donnees.heure_depart,
  };
  const erreurHoraires = validerHoraires(horaires, mode);
  if (erreurHoraires) throw new Error(erreurHoraires);
  try {
    await run(
      `UPDATE postes
          SET libelle = ?, heure_arrivee = ?, debut_pause = ?, fin_pause = ?, heure_depart = ?,
              mode = ?
        WHERE id = ?`,
      [
        libelle,
        horaires.heure_arrivee,
        horaires.debut_pause,
        horaires.fin_pause,
        horaires.heure_depart,
        mode,
        id,
      ],
    );
  } catch (erreur) {
    const message = erreur instanceof Error ? erreur.message : String(erreur);
    if (/UNIQUE constraint failed: postes\.libelle/i.test(message)) {
      throw new Error("Un poste portant ce nom existe déjà.");
    }
    throw new Error(`Modification du poste impossible : ${message}`);
  }
  await journaliser(
    "poste_modifie",
    id,
    mode === "flexible"
      ? `${postes[0].libelle} → ${libelle} · flexible (arrivée/départ)`
      : `${postes[0].libelle} → ${libelle} · ${horaires.heure_arrivee}/${horaires.debut_pause}-${horaires.fin_pause}/${horaires.heure_depart}`,
  );
}

export async function desactiverPoste(id: string): Promise<void> {
  const postes = await listerPostes();
  const poste = postes.find(item => item.id === id);
  if (!poste) throw new Error("Poste introuvable.");
  if (poste.employes_actifs > 0) {
    throw new Error("Rattachez d'abord les employés actifs à un autre poste.");
  }
  await run("UPDATE postes SET actif = 0 WHERE id = ?", [id]);
  await journaliser("poste_desactive", id, poste.libelle);
}

/** Réactive un poste sans modifier ses horaires. */
export async function activerPoste(id: string): Promise<void> {
  const postes = await query<{ libelle: string }>("SELECT libelle FROM postes WHERE id = ?", [id]);
  if (!postes.length) throw new Error("Poste introuvable.");
  await run("UPDATE postes SET actif = 1 WHERE id = ?", [id]);
  await journaliser("poste_active", id, postes[0].libelle);
}

/** Suppression définitive, refusée tant qu'un employé reste rattaché au poste. */
export async function supprimerPoste(id: string): Promise<void> {
  const postes = await query<{ libelle: string }>("SELECT libelle FROM postes WHERE id = ?", [id]);
  if (!postes.length) throw new Error("Poste introuvable.");
  const rattaches = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM utilisateurs WHERE poste_id = ?",
    [id],
  );
  if (Number(rattaches[0]?.n) > 0) {
    throw new Error("Rattachez d'abord tous les employés à un autre poste avant la suppression.");
  }
  await transaction([
    { sql: "DELETE FROM postes WHERE id = ?", bind: [id] },
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'poste_supprime', ?, ?, ?)",
      bind: [globalThis.crypto.randomUUID(), id, postes[0].libelle, new Date().toISOString()],
    },
  ]);
}

export async function listerEmployes(): Promise<Employe[]> {
  const lignes = await query<Employe>(`
    SELECT u.id, u.nom, u.prenom, u.matricule, u.email, u.photo, u.poste_id, p.libelle AS poste_libelle,
           u.statut_biometrie, u.actif, u.cree_le, b.payload_qr,
           CASE WHEN EXISTS (
             SELECT 1 FROM biometries bv
              WHERE bv.utilisateur_id = u.id AND bv.type = 'visage'
           ) THEN 1 ELSE 0 END AS visage_enregistre,
           CASE WHEN EXISTS (
             SELECT 1 FROM biometries be
              WHERE be.utilisateur_id = u.id AND be.type = 'empreinte'
           ) THEN 1 ELSE 0 END AS empreinte_enregistre,
           CASE WHEN b.id IS NULL THEN 0 ELSE 1 END AS badge_present
      FROM utilisateurs u
      LEFT JOIN postes p ON p.id = u.poste_id
      LEFT JOIN badges b ON b.utilisateur_id = u.id
     WHERE u.role = 'employe'
     ORDER BY u.nom COLLATE NOCASE, u.prenom COLLATE NOCASE
  `);
  const etats = await listerEtatsBiometries();
  return lignes.map(employe => ({
    ...employe,
    visage_lisible: etats[employe.id]?.visageLisible ? 1 : 0,
    empreinte_lisible: etats[employe.id]?.empreinteLisible ? 1 : 0,
  }));
}

/**
 * Crée un employé avec son compte local et son badge en une seule transaction.
 * Aucun mot de passe n'est demandé : l'employé pointe avec son QR, puis avec la
 * biométrie enrôlée par l'Admin depuis la liste des employés. Le jeton du badge
 * est conservé uniquement sous forme d'empreinte SHA-256. Les colonnes
 * historiques `pass_hash` et `sel` restent vides pour les employés (le schéma
 * local les exige encore) ; seul le compte Admin a un mot de passe.
 */
export async function creerEmploye(donnees: NouvelEmploye): Promise<ResultatCreationEmploye> {
  const nom = donnees.nom.trim();
  const prenom = donnees.prenom.trim();
  const email = donnees.email.trim().toLowerCase();

  if (!nom || !prenom) throw new Error("Le nom et le prénom sont obligatoires.");
  if (!emailValide(email)) throw new Error("Adresse e-mail invalide.");
  if (!estPhotoValide(donnees.photo)) {
    throw new Error(
      "La photo de l'employé est obligatoire : importez un fichier ou prenez une photo avec la caméra.",
    );
  }

  if (donnees.posteId) {
    const postes = await query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM postes WHERE id = ? AND actif = 1",
      [donnees.posteId],
    );
    if (!postes[0]?.n) throw new Error("Le poste sélectionné est introuvable ou désactivé.");
  }

  /* Le quota compte tous les employés (actifs et inactifs), hors Admin. */
  await exigerQuotaDisponible();

  const jeton = octetsAleatoiresBase64url(32);
  const jetonHash = await empreinteSha256(jeton);
  const payloadQr = `RHCL:${jeton}`;
  const matricule = genererMatricule();
  const id = globalThis.crypto.randomUUID();
  const maintenant = new Date().toISOString();

  try {
    await transaction([
      {
        sql: `INSERT INTO utilisateurs
                (id, nom, prenom, matricule, email, photo, pass_hash, sel, role, poste_id,
                 statut_biometrie, actif, cree_le)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'employe', ?, 'non_enrole', 1, ?)`,
        bind: [id, nom, prenom, matricule, email, donnees.photo, "", "", donnees.posteId, maintenant],
      },
      {
        sql: `INSERT INTO badges
                (id, utilisateur_id, jeton_hash, payload_qr, actif, cree_le)
              VALUES (?, ?, ?, ?, 1, ?)`,
        bind: [globalThis.crypto.randomUUID(), id, jetonHash, payloadQr, maintenant],
      },
      {
        sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'employe_cree', ?, ?, ?)",
        bind: [
          globalThis.crypto.randomUUID(),
          id,
          `${matricule} · ${prenom} ${nom} · ${email} · badge=${payloadQr.slice(0, 12)}…`,
          maintenant,
        ],
      },
    ]);
  } catch (erreur) {
    const message = erreur instanceof Error ? erreur.message : String(erreur);
    if (/UNIQUE constraint failed: utilisateurs\.email/i.test(message)) {
      throw new Error("Un employé avec cette adresse e-mail existe déjà.");
    }
    throw new Error(`Création de l'employé impossible : ${message}`);
  }

  return { id, nom, prenom, matricule, email, payloadQr };
}

export interface ModificationsEmploye {
  actif: boolean;
  posteId: string | null;
  /** Champs facultatifs : absents, les valeurs actuelles sont conservées. */
  nom?: string;
  prenom?: string;
  email?: string;
  photo?: string;
}

/**
 * Modifie l'identité, le poste et l'état d'un employé. Les champs d'identité
 * sont facultatifs pour permettre la bascule rapide actif/inactif depuis la
 * liste. Le compte Admin est intact.
 */
export async function modifierEmploye(
  id: string,
  donnees: ModificationsEmploye,
): Promise<void> {
  const utilisateurs = await query<{
    role: string;
    nom: string;
    prenom: string;
    email: string;
    photo: string | null;
    actif: number;
    poste_id: string | null;
  }>(
    "SELECT role, nom, prenom, email, photo, actif, poste_id FROM utilisateurs WHERE id = ?",
    [id],
  );
  if (!utilisateurs.length) throw new Error("Employé introuvable.");
  if (utilisateurs[0].role !== "employe") throw new Error("Le compte Admin ne peut pas être modifié ici.");

  const actuel = utilisateurs[0];
  const nom = (donnees.nom ?? actuel.nom).trim();
  const prenom = (donnees.prenom ?? actuel.prenom).trim();
  const email = (donnees.email ?? actuel.email).trim().toLowerCase();
  if (!nom || !prenom) throw new Error("Le nom et le prénom sont obligatoires.");
  if (!emailValide(email)) throw new Error("Adresse e-mail invalide.");
  if (donnees.photo !== undefined && !estPhotoValide(donnees.photo)) {
    throw new Error("Photo invalide : importez une image ou reprenez la photo.");
  }
  const photo = donnees.photo ?? actuel.photo;

  /* Conserver un poste devenu inactif est autorisé ; seul un changement vers
     un poste inactif est refusé. */
  if (donnees.posteId && donnees.posteId !== actuel.poste_id) {
    const postes = await query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM postes WHERE id = ? AND actif = 1",
      [donnees.posteId],
    );
    if (!postes[0]?.n) throw new Error("Le poste sélectionné est introuvable ou désactivé.");
  }

  try {
    await run(
      "UPDATE utilisateurs SET nom = ?, prenom = ?, email = ?, photo = ?, actif = ?, poste_id = ? WHERE id = ?",
      [nom, prenom, email, photo, donnees.actif ? 1 : 0, donnees.posteId, id],
    );
  } catch (erreur) {
    const message = erreur instanceof Error ? erreur.message : String(erreur);
    if (/UNIQUE constraint failed: utilisateurs\.email/i.test(message)) {
      throw new Error("Un employé avec cette adresse e-mail existe déjà.");
    }
    throw new Error(`Modification de l'employé impossible : ${message}`);
  }

  const actifChange = Boolean(actuel.actif) !== donnees.actif;
  const action = actifChange
    ? donnees.actif
      ? "employe_active"
      : "employe_desactive"
    : "employe_modifie";
  await journaliser(
    action,
    id,
    `${prenom} ${nom} · ${email} · poste=${donnees.posteId || "aucun"} · actif=${donnees.actif ? "oui" : "non"}`,
  );
}

/** Suppression possible uniquement si l'employé n'a aucun pointage. */
export async function supprimerEmploye(id: string): Promise<void> {
  const utilisateurs = await query<{ role: string }>("SELECT role FROM utilisateurs WHERE id = ?", [id]);
  if (!utilisateurs.length) throw new Error("Employé introuvable.");
  if (utilisateurs[0].role !== "employe") throw new Error("Le compte Admin ne peut pas être supprimé.");

  const pointages = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM pointages WHERE utilisateur_id = ?",
    [id],
  );
  if (Number(pointages[0]?.n) > 0) {
    throw new Error("Cet employé possède des pointages : la suppression est refusée.");
  }

  const maintenant = new Date().toISOString();
  await transaction([
    { sql: "DELETE FROM badges WHERE utilisateur_id = ?", bind: [id] },
    { sql: "DELETE FROM utilisateurs WHERE id = ?", bind: [id] },
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'employe_supprime', ?, '', ?)",
      bind: [globalThis.crypto.randomUUID(), id, maintenant],
    },
  ]);
}

/** Derniers pointages locaux (consultation Admin) + tous les badge à valider. */
export async function listerPointages(): Promise<Pointage[]> {
  return query<Pointage>(`
    SELECT pt.id, u.nom, u.prenom, u.matricule, u.photo AS photo_employe,
           p.libelle AS poste_libelle, p.heure_arrivee, COALESCE(p.mode, 'standard') AS poste_mode,
           (SELECT site FROM configuration LIMIT 1) AS site,
           pt.type, pt.detected_at, pt.methode, pt.identite,
           pt.statut_sync, pt.statut_validation, pt.photo_capture, pt.sheet_ligne_id,
           sq.synced_at, sq.tentatives, sq.dernier_erreur
      FROM pointages pt
      JOIN utilisateurs u ON u.id = pt.utilisateur_id
      LEFT JOIN postes p ON p.id = u.poste_id
      LEFT JOIN sync_queue sq ON sq.pointage_id = pt.id
     WHERE pt.statut_validation = 'a_valider'
        OR pt.id IN (
             SELECT id FROM pointages ORDER BY detected_at DESC LIMIT 100
           )
     ORDER BY pt.detected_at DESC
  `);
}
