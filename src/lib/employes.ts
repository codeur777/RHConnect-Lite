/** Gestion locale des postes, des employés et de leurs badges QR. */

import { hacherMotDePasse, validerMotDePasse } from "./auth";
import { codeAleatoire6, empreinteSha256, genererMatricule, octetsAleatoiresBase64url } from "./crypto";
import { journaliser, query, run, transaction } from "./db";

/** Horaires applicables à un poste : utilisés pour détecter les retards. */
export interface HorairesPoste {
  heure_arrivee: string;
  debut_pause: string;
  fin_pause: string;
  heure_depart: string;
}

export const HORAIRES_DEFAUT: HorairesPoste = {
  heure_arrivee: "07:30",
  debut_pause: "12:00",
  fin_pause: "14:00",
  heure_depart: "17:30",
};

export interface Poste extends HorairesPoste {
  id: string;
  libelle: string;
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
  poste_id: string | null;
  poste_libelle: string | null;
  statut_biometrie: "non_enrole" | "enrole";
  actif: number;
  cree_le: string;
  payload_qr: string | null;
  code_activation_defini: number;
  badge_present: number;
}

export interface Pointage {
  id: string;
  nom: string;
  prenom: string;
  type: string;
  detected_at: string;
  methode: string;
  identite: string;
  statut_sync: string;
  sheet_ligne_id: number | null;
  synced_at: string | null;
  tentatives: number;
  dernier_erreur: string;
}

export interface NouvelEmploye {
  nom: string;
  prenom: string;
  email: string;
  password: string;
  posteId: string | null;
}

export interface ResultatCreationEmploye {
  id: string;
  nom: string;
  prenom: string;
  matricule: string;
  email: string;
  /** Code à six chiffres à remettre en main propre, non stocké en clair. */
  codeActivation: string;
  /** Charge QR `RHCL:<code>:<jeton>` ; le jeton n'est stocké que haché. */
  payloadQr: string;
}

function emailValide(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Liste des postes, avec le nombre d'employés actifs rattachés. */
export async function listerPostes(): Promise<Poste[]> {
  return query<Poste>(`
    SELECT p.id, p.libelle, p.actif, p.cree_le,
           p.heure_arrivee, p.debut_pause, p.fin_pause, p.heure_depart,
           (SELECT COUNT(*) FROM utilisateurs u
             WHERE u.poste_id = p.id AND u.actif = 1 AND u.role = 'employe') AS employes_actifs
      FROM postes p
     ORDER BY p.libelle COLLATE NOCASE
  `);
}

/** Valide une heure au format HH:MM, avec des bornes cohérentes. */
export function validerHoraires(horaires: HorairesPoste): string | null {
  const format = /^([01]\d|2[0-3]):[0-5]\d$/;
  const noms: Record<keyof HorairesPoste, string> = {
    heure_arrivee: "Heure d'arrivée",
    debut_pause: "Début de pause",
    fin_pause: "Fin de pause",
    heure_depart: "Heure de départ",
  };
  for (const [cle, valeur] of Object.entries(horaires) as Array<[keyof HorairesPoste, string]>) {
    if (!format.test(valeur)) return `${noms[cle]} : saisissez une heure valide (HH:MM).`;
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
): Promise<string> {
  const libelle = libelleBrut.trim();
  if (libelle.length < 2 || libelle.length > 60) {
    throw new Error("Le libellé du poste doit contenir entre 2 et 60 caractères.");
  }
  const erreurHoraires = validerHoraires(horaires);
  if (erreurHoraires) throw new Error(erreurHoraires);

  const id = globalThis.crypto.randomUUID();
  try {
    await run(
      `INSERT INTO postes
         (id, libelle, heure_arrivee, debut_pause, fin_pause, heure_depart, actif, cree_le)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        id,
        libelle,
        horaires.heure_arrivee,
        horaires.debut_pause,
        horaires.fin_pause,
        horaires.heure_depart,
        new Date().toISOString(),
      ],
    );
  } catch {
    throw new Error("Un poste portant ce nom existe déjà.");
  }
  await journaliser(
    "poste_cree",
    id,
    `${libelle} · ${horaires.heure_arrivee}/${horaires.debut_pause}-${horaires.fin_pause}/${horaires.heure_depart}`,
  );
  return id;
}

/** Met à jour les horaires d'un poste sans toucher à son libellé ni à son statut. */
export async function modifierHorairesPoste(id: string, horaires: HorairesPoste): Promise<void> {
  const postes = await query<{ libelle: string }>("SELECT libelle FROM postes WHERE id = ?", [id]);
  if (!postes.length) throw new Error("Poste introuvable.");
  const erreurHoraires = validerHoraires(horaires);
  if (erreurHoraires) throw new Error(erreurHoraires);
  await run(
    "UPDATE postes SET heure_arrivee = ?, debut_pause = ?, fin_pause = ?, heure_depart = ? WHERE id = ?",
    [horaires.heure_arrivee, horaires.debut_pause, horaires.fin_pause, horaires.heure_depart, id],
  );
  await journaliser("poste_horaires_modifies", id, postes[0].libelle);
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
  return query<Employe>(`
    SELECT u.id, u.nom, u.prenom, u.matricule, u.email, u.poste_id, p.libelle AS poste_libelle,
           u.statut_biometrie, u.actif, u.cree_le, b.payload_qr,
           CASE WHEN u.code_activation_hash IS NULL THEN 0 ELSE 1 END AS code_activation_defini,
           CASE WHEN b.id IS NULL THEN 0 ELSE 1 END AS badge_present
      FROM utilisateurs u
      LEFT JOIN postes p ON p.id = u.poste_id
      LEFT JOIN badges b ON b.utilisateur_id = u.id
     WHERE u.role = 'employe'
     ORDER BY u.nom COLLATE NOCASE, u.prenom COLLATE NOCASE
  `);
}

/**
 * Crée un employé avec son compte local et son badge en une seule transaction.
 * Le mot de passe est haché (PBKDF2), le code d'activation et le jeton QR ne
 * sont conservés que sous forme d'empreintes SHA-256.
 */
export async function creerEmploye(donnees: NouvelEmploye): Promise<ResultatCreationEmploye> {
  const nom = donnees.nom.trim();
  const prenom = donnees.prenom.trim();
  const email = donnees.email.trim().toLowerCase();

  if (!nom || !prenom) throw new Error("Le nom et le prénom sont obligatoires.");
  if (!emailValide(email)) throw new Error("Adresse e-mail invalide.");
  const erreurMotDePasse = validerMotDePasse(donnees.password);
  if (erreurMotDePasse) throw new Error(erreurMotDePasse);

  const licences = await query<{ code_client: string }>("SELECT code_client FROM licence LIMIT 1");
  const codeClient = licences[0]?.code_client;
  if (!codeClient) throw new Error("Aucune licence valide sur ce poste.");

  if (donnees.posteId) {
    const postes = await query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM postes WHERE id = ? AND actif = 1",
      [donnees.posteId],
    );
    if (!postes[0]?.n) throw new Error("Le poste sélectionné est introuvable ou désactivé.");
  }

  const motsCles = await hacherMotDePasse(donnees.password);
  const codeActivation = codeAleatoire6();
  const codeHash = await empreinteSha256(codeActivation);
  const jeton = octetsAleatoiresBase64url(32);
  const jetonHash = await empreinteSha256(jeton);
  const payloadQr = `RHCL:${codeClient}:${jeton}`;
  const matricule = genererMatricule();
  const id = globalThis.crypto.randomUUID();
  const maintenant = new Date().toISOString();

  try {
    await transaction([
      {
        sql: `INSERT INTO utilisateurs
                (id, nom, prenom, matricule, email, pass_hash, sel, role, poste_id,
                 statut_biometrie, code_activation_hash, actif, cree_le)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'employe', ?, 'non_enrole', ?, 1, ?)`,
        bind: [id, nom, prenom, matricule, email, motsCles.hash, motsCles.sel, donnees.posteId, codeHash, maintenant],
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
  } catch {
    throw new Error("Un employé avec cette adresse e-mail existe déjà sur ce poste.");
  }

  return { id, nom, prenom, matricule, email, codeActivation, payloadQr };
}

/** Active/désactive un employé et/ou change son poste. Le compte Admin est intact. */
export async function modifierEmploye(
  id: string,
  { actif, posteId }: { actif: boolean; posteId: string | null },
): Promise<void> {
  const utilisateurs = await query<{ role: string }>("SELECT role FROM utilisateurs WHERE id = ?", [id]);
  if (!utilisateurs.length) throw new Error("Employé introuvable.");
  if (utilisateurs[0].role !== "employe") throw new Error("Le compte Admin ne peut pas être modifié ici.");

  if (posteId) {
    const postes = await query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM postes WHERE id = ? AND actif = 1",
      [posteId],
    );
    if (!postes[0]?.n) throw new Error("Le poste sélectionné est introuvable ou désactivé.");
  }

  await run("UPDATE utilisateurs SET actif = ?, poste_id = ? WHERE id = ?", [
    actif ? 1 : 0,
    posteId,
    id,
  ]);
  await journaliser(actif ? "employe_active" : "employe_desactive", id, `poste=${posteId || "aucun"}`);
}

/**
 * Remplace le code d'activation par un nouveau code à six chiffres. Le code
 * initial n'étant stocké que haché, il ne peut pas être réaffiché : la
 * régénération est le seul moyen sûr de remettre un code à l'employé.
 */
export async function regenererCodeActivation(id: string): Promise<string> {
  const utilisateurs = await query<{ role: string }>(
    "SELECT role FROM utilisateurs WHERE id = ?",
    [id],
  );
  if (!utilisateurs.length || utilisateurs[0].role !== "employe") {
    throw new Error("Employé introuvable.");
  }
  const code = codeAleatoire6();
  const hash = await empreinteSha256(code);
  await run("UPDATE utilisateurs SET code_activation_hash = ? WHERE id = ?", [hash, id]);
  await journaliser(
    "code_activation_regenere",
    id,
    "Nouveau code remis en main propre ; ancien code invalidé.",
  );
  return code;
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

/** Derniers pointages locaux (consultation Admin). */
export async function listerPointages(): Promise<Pointage[]> {
  return query<Pointage>(`
    SELECT pt.id, u.nom, u.prenom, pt.type, pt.detected_at, pt.methode, pt.identite,
           pt.statut_sync, pt.sheet_ligne_id, sq.synced_at, sq.tentatives, sq.dernier_erreur
      FROM pointages pt
      JOIN utilisateurs u ON u.id = pt.utilisateur_id
      LEFT JOIN sync_queue sq ON sq.pointage_id = pt.id
     ORDER BY pt.detected_at DESC
     LIMIT 100
  `);
}
