/** Modèles biométriques locaux, chiffrés AES-GCM, et enrôlement par l'Admin. */

import { chiffrerModele, dechiffrerModele } from "./cleBiometrie";
import { journaliser, query, transaction } from "./db";
import { testerAgent, identifierEmpreinte as identifierEmpreinteSurAgent } from "./empreinte";

export interface ModeleVisage {
  type: "visage";
  /** Descripteurs 128-D (3 à 5), aucun pixel ni photo conservé. */
  descripteurs: number[][];
  /** Angles de tête approximatifs observés pendant l'enrôlement. */
  angles: number[];
}

export interface ModeleEmpreinte {
  type: "empreinte";
  templates: string[];
  lecteurId: string;
}

export type ModeleBiometrie = ModeleVisage | ModeleEmpreinte;

export interface BiometrieStockee {
  id: string;
  type: "visage" | "empreinte";
  lecteur_id: string;
  cree_le: string;
  modele: ModeleBiometrie;
}

function validerModele(modele: ModeleBiometrie): void {
  if (modele.type === "visage" && (modele.descripteurs.length < 3 || modele.descripteurs.length > 5)) {
    throw new Error("Trois à cinq descripteurs faciaux sont requis.");
  }
  if (modele.type === "empreinte" && modele.templates.length !== 3) {
    throw new Error("Trois poses du même doigt sont requises pour le lecteur.");
  }
}

function distanceEuclidienne(a: number[], b: number[]): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let somme = 0;
  for (let index = 0; index < a.length; index += 1) {
    const difference = a[index] - b[index];
    somme += difference * difference;
  }
  return Math.sqrt(somme);
}

/**
 * Enrôlement Admin : ajoute une modalité (visage ou empreinte) sans code
 * d'activation. La transaction chiffre le modèle, marque l'employé comme
 * enrôlé et journalise l'opération. L'employé peut être créé sans biométrie et
 * être enrôlé plus tard depuis la liste des employés.
 */
export async function enregistrerBiometrie(options: {
  utilisateurId: string;
  modele: ModeleBiometrie;
}): Promise<void> {
  const { utilisateurId, modele } = options;
  const utilisateurs = await query<{ statut_biometrie: string; role: string }>(
    "SELECT statut_biometrie, role FROM utilisateurs WHERE id = ? AND actif = 1",
    [utilisateurId],
  );
  if (!utilisateurs.length || utilisateurs[0].role !== "employe") {
    throw new Error("Employé introuvable ou désactivé.");
  }

  const existants = await query<{ id: string }>(
    "SELECT id FROM biometries WHERE utilisateur_id = ? AND type = ? LIMIT 1",
    [utilisateurId, modele.type],
  );
  if (existants.length) {
    throw new Error(
      modele.type === "visage"
        ? "Le visage de cet employé est déjà enregistré."
        : "L'empreinte de cet employé est déjà enregistrée.",
    );
  }

  validerModele(modele);

  const { chiffre, iv } = await chiffrerModele(modele);
  const maintenant = new Date().toISOString();
  const premiereModalite = utilisateurs[0].statut_biometrie !== "enrole";
  const action = premiereModalite ? "biometrie_enrolee" : "biometrie_modale_ajoutee";

  await transaction([
    {
      sql: `INSERT INTO biometries
              (id, utilisateur_id, type, modele_chiffre, iv, lecteur_id, cree_le)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        utilisateurId,
        modele.type,
        chiffre,
        iv,
        modele.type === "empreinte" ? modele.lecteurId : "",
        maintenant,
      ],
    },
    {
      sql: "UPDATE utilisateurs SET statut_biometrie = 'enrole' WHERE id = ?",
      bind: [utilisateurId],
    },
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)",
      bind: [
        globalThis.crypto.randomUUID(),
        action,
        utilisateurId,
        `${modele.type} · chiffré AES-GCM · aucune donnée en clair`,
        maintenant,
      ],
    },
  ]);
}

/** Modalités biométriques disponibles pour un employé. */
export async function listerModalitesBiometrie(
  utilisateurId: string,
): Promise<{ visage: boolean; empreinte: boolean }> {
  const lignes = await query<{ type: "visage" | "empreinte" }>(
    "SELECT DISTINCT type FROM biometries WHERE utilisateur_id = ?",
    [utilisateurId],
  );
  return {
    visage: lignes.some(ligne => ligne.type === "visage"),
    empreinte: lignes.some(ligne => ligne.type === "empreinte"),
  };
}

export async function chargerBiometrie(
  utilisateurId: string,
  type?: "visage" | "empreinte",
): Promise<BiometrieStockee | null> {
  const lignes = await query<{
    id: string;
    type: "visage" | "empreinte";
    modele_chiffre: string;
    iv: string;
    lecteur_id: string;
    cree_le: string;
  }>(
    `SELECT id, type, modele_chiffre, iv, lecteur_id, cree_le
       FROM biometries
      WHERE utilisateur_id = ? ${type ? "AND type = ?" : ""}
      ORDER BY cree_le DESC LIMIT 1`,
    type ? [utilisateurId, type] : [utilisateurId],
  );
  const ligne = lignes[0];
  if (!ligne) return null;
  const modele = await dechiffrerModele<ModeleBiometrie>(ligne.modele_chiffre, ligne.iv);
  return { ...ligne, modele };
}

/** Comparaison 1:N locale d'un descripteur facial avec les descripteurs enrôlés. */
export async function verifierVisage(
  utilisateurId: string,
  descripteur: number[],
): Promise<{ ok: boolean; distance: number; message: string }> {
  const biometrie = await chargerBiometrie(utilisateurId, "visage");
  if (!biometrie || biometrie.modele.type !== "visage") {
    return { ok: false, distance: Number.POSITIVE_INFINITY, message: "Aucun modèle facial enrôlé." };
  }
  const distance = Math.min(
    ...biometrie.modele.descripteurs.map(reference => distanceEuclidienne(reference, descripteur)),
  );
  const ok = distance <= 0.48;
  if (!ok) {
    await journaliser("biometrie_refus", utilisateurId, `visage · distance=${distance.toFixed(3)}`);
  }
  return {
    ok,
    distance,
    message: ok ? "Visage reconnu." : "Visage non reconnu sur ce poste.",
  };
}

/**
 * Identification 1:N : retrouve l'employé à partir d'un descripteur facial,
 * sans badge préalable. Le seuil est identique à la vérification 1:1.
 */
export async function identifierVisage(descripteur: number[]): Promise<{
  ok: boolean;
  utilisateurId?: string;
  distance: number;
  message: string;
}> {
  const lignes = await query<{ utilisateur_id: string; modele_chiffre: string; iv: string }>(`
    SELECT b.utilisateur_id, b.modele_chiffre, b.iv
      FROM biometries b
      JOIN utilisateurs u ON u.id = b.utilisateur_id
     WHERE b.type = 'visage' AND u.role = 'employe' AND u.actif = 1
  `);

  let meilleurId: string | undefined;
  let meilleureDistance = Number.POSITIVE_INFINITY;
  for (const ligne of lignes) {
    const modele = await dechiffrerModele<ModeleBiometrie>(ligne.modele_chiffre, ligne.iv);
    if (modele.type !== "visage") continue;
    for (const reference of modele.descripteurs) {
      const distance = distanceEuclidienne(reference, descripteur);
      if (distance < meilleureDistance) {
        meilleureDistance = distance;
        meilleurId = ligne.utilisateur_id;
      }
    }
  }

  const ok = !!meilleurId && meilleureDistance <= 0.48;
  if (!ok) {
    await journaliser("biometrie_refus", "", `visage 1:N · distance=${meilleureDistance.toFixed(3)}`);
  }
  return {
    ok,
    utilisateurId: ok ? meilleurId : undefined,
    distance: meilleureDistance,
    message: ok ? "Visage reconnu." : "Aucun visage enregistré ne correspond.",
  };
}

interface LigneEmpreinte {
  utilisateur_id: string;
  modele_chiffre: string;
  iv: string;
  lecteur_id: string;
}

async function lireEmpreintes(
  lecture: (ligne: LigneEmpreinte) => boolean,
): Promise<Array<{ utilisateurId: string; templates: string[] }>> {
  const lignes = await query<LigneEmpreinte>(`
    SELECT b.utilisateur_id, b.modele_chiffre, b.iv, b.lecteur_id
      FROM biometries b
      JOIN utilisateurs u ON u.id = b.utilisateur_id
     WHERE b.type = 'empreinte' AND u.role = 'employe' AND u.actif = 1
  `);
  const candidats: Array<{ utilisateurId: string; templates: string[] }> = [];
  for (const ligne of lignes) {
    if (!lecture(ligne)) continue;
    const modele = await dechiffrerModele<ModeleBiometrie>(ligne.modele_chiffre, ligne.iv);
    if (modele.type === "empreinte" && modele.templates.length) {
      candidats.push({ utilisateurId: ligne.utilisateur_id, templates: modele.templates });
    }
  }
  return candidats;
}

/** Identification 1:N via le lecteur matériel local (une seule pose du doigt). */
export async function identifierEmpreinteAgent(): Promise<{
  ok: boolean;
  utilisateurId?: string;
  message: string;
  tentative: boolean;
}> {
  const sante = await testerAgent();
  if (!sante.ok) return { ok: false, message: sante.message, tentative: false };
  const candidats = await lireEmpreintes(ligne => ligne.lecteur_id === sante.lecteur_id);
  if (!candidats.length) {
    return { ok: false, message: "Aucune empreinte enregistrée sur ce lecteur.", tentative: false };
  }
  const resultat = await identifierEmpreinteSurAgent(candidats);
  if (!resultat.ok) await journaliser("biometrie_refus", "", `empreinte 1:N · lecteur=${sante.lecteur_id}`);
  return { ...resultat, tentative: true };
}

/** Réinitialisation Admin : supprime tous les modèles et repasse l'employé à non enrôlé. */
export async function reinitialiserBiometrie(utilisateurId: string): Promise<void> {
  const utilisateurs = await query<{ role: string }>(
    "SELECT role FROM utilisateurs WHERE id = ? AND actif = 1",
    [utilisateurId],
  );
  if (!utilisateurs.length || utilisateurs[0].role !== "employe") {
    throw new Error("Employé introuvable ou désactivé.");
  }
  await transaction([
    { sql: "DELETE FROM biometries WHERE utilisateur_id = ?", bind: [utilisateurId] },
    {
      sql: "UPDATE utilisateurs SET statut_biometrie = 'non_enrole' WHERE id = ?",
      bind: [utilisateurId],
    },
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, 'biometrie_reinitialisee', ?, ?, ?)",
      bind: [
        globalThis.crypto.randomUUID(),
        utilisateurId,
        "Modèles supprimés · ré-enrôlement depuis la liste des employés",
        new Date().toISOString(),
      ],
    },
  ]);
}
