/** Modèles biométriques locaux, chiffrés AES-GCM, et enrôlement par l'Admin. */

import { chargerUtilisateur, lireIdSession } from "./auth";
import { chiffrerModele, dechiffrerModele } from "./cleBiometrie";
import { journaliser, query, transaction, type EtapeTransaction } from "./db";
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

export interface EtatModalitesBiometrie {
  visage: boolean;
  empreinte: boolean;
  visageLisible: boolean;
  empreinteLisible: boolean;
}

function validerModele(modele: ModeleBiometrie): void {
  if (modele.type === "visage") {
    if (modele.descripteurs.length < 3 || modele.descripteurs.length > 5) {
      throw new Error("Trois à cinq descripteurs faciaux sont requis.");
    }
    if (modele.angles.length !== modele.descripteurs.length) {
      throw new Error("Chaque descripteur facial doit avoir un angle associé.");
    }
    for (const descripteur of modele.descripteurs) {
      if (
        descripteur.length !== 128 ||
        !descripteur.every(valeur => Number.isFinite(valeur))
      ) {
        throw new Error("Descripteur facial invalide : 128 valeurs finies attendues.");
      }
    }
    if (!modele.angles.every(angle => Number.isFinite(angle))) {
      throw new Error("Angles faciaux invalides.");
    }
  }
  if (modele.type === "empreinte") {
    if (
      modele.templates.length !== 3 ||
      !modele.templates.every(template => typeof template === "string" && template.trim().length > 0)
    ) {
      throw new Error("Trois poses du même doigt sont requises pour le lecteur.");
    }
    if (!modele.lecteurId.trim()) {
      throw new Error("Identifiant du lecteur d'empreinte manquant.");
    }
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

async function exigerAdmin(): Promise<void> {
  const id = lireIdSession();
  const utilisateur = id ? await chargerUtilisateur(id) : null;
  if (!utilisateur || utilisateur.role !== "admin") {
    throw new Error("Action réservée à l'administrateur.");
  }
}

/**
 * Enrôlement Admin : ajoute une modalité (visage ou empreinte) sans code
 * d'activation. La transaction chiffre le modèle, met à jour le statut et
 * journalise l'opération. L'employé peut être créé sans biométrie et être
 * enrôlé plus tard depuis la liste des employés.
 */
export async function enregistrerBiometrie(options: {
  utilisateurId: string;
  modele: ModeleBiometrie;
  /**
   * Remplace un modèle déjà enregistré pour cette modalité. Sans ce drapeau,
   * un doublon est refusé (création initiale).
   */
  remplacer?: boolean;
}): Promise<void> {
  await exigerAdmin();
  const { utilisateurId, modele, remplacer = false } = options;
  const utilisateurs = await query<{ role: string }>(
    "SELECT role FROM utilisateurs WHERE id = ? AND actif = 1",
    [utilisateurId],
  );
  if (!utilisateurs.length || utilisateurs[0].role !== "employe") {
    throw new Error("Employé introuvable ou désactivé.");
  }

  const existants = await query<{ id: string }>(
    "SELECT id FROM biometries WHERE utilisateur_id = ? AND type = ? LIMIT 1",
    [utilisateurId, modele.type],
  );
  if (existants.length && !remplacer) {
    throw new Error(
      modele.type === "visage"
        ? "Le visage de cet employé est déjà enregistré. Utilisez « Remplacer » pour le modifier."
        : "L'empreinte de cet employé est déjà enregistrée. Utilisez « Remplacer » pour la modifier.",
    );
  }

  validerModele(modele);

  const modalites = await query<{ type: "visage" | "empreinte" }>(
    "SELECT DISTINCT type FROM biometries WHERE utilisateur_id = ?",
    [utilisateurId],
  );
  const auraVisage =
    modalites.some(ligne => ligne.type === "visage") || modele.type === "visage";
  const auraEmpreinte =
    modalites.some(ligne => ligne.type === "empreinte") || modele.type === "empreinte";
  const complet = auraVisage && auraEmpreinte;

  const { chiffre, iv } = await chiffrerModele(modele);
  const maintenant = new Date().toISOString();
  const remplacement = existants.length > 0;
  const action = remplacement
    ? "biometrie_remplacee"
    : complet
      ? "biometrie_enrolee"
      : "biometrie_modale_ajoutee";

  const etapes: EtapeTransaction[] = [];
  if (remplacement) {
    etapes.push({
      sql: "DELETE FROM biometries WHERE utilisateur_id = ? AND type = ?",
      bind: [utilisateurId, modele.type],
    });
  }
  etapes.push(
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
      sql: "UPDATE utilisateurs SET statut_biometrie = ? WHERE id = ?",
      bind: [complet ? "enrole" : "non_enrole", utilisateurId],
    },
    {
      sql: "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)",
      bind: [
        globalThis.crypto.randomUUID(),
        action,
        utilisateurId,
        `${modele.type} · chiffré AES-GCM · ${
          remplacement
            ? "modèle remplacé"
            : complet
              ? "biométrie complète"
              : "en attente de l'autre modalité"
        } · aucune donnée en clair`,
        maintenant,
      ],
    },
  );

  await transaction(etapes);
}

async function etatsDepuisLignes(
  lignes: Array<{
    utilisateur_id: string;
    type: "visage" | "empreinte";
    modele_chiffre: string;
    iv: string;
  }>,
): Promise<Record<string, EtatModalitesBiometrie>> {
  const etats: Record<string, EtatModalitesBiometrie> = {};
  for (const ligne of lignes) {
    const etat = (etats[ligne.utilisateur_id] ??= {
      visage: false,
      empreinte: false,
      visageLisible: false,
      empreinteLisible: false,
    });

    if (ligne.type === "visage") {
      etat.visage = true;
      if (!etat.visageLisible) {
        try {
          await dechiffrerModele(ligne.modele_chiffre, ligne.iv);
          etat.visageLisible = true;
        } catch {
          /* Modèle illisible : l'Admin devra réinitialiser puis ré-enrôler. */
        }
      }
    } else if (ligne.type === "empreinte") {
      etat.empreinte = true;
      if (!etat.empreinteLisible) {
        try {
          await dechiffrerModele(ligne.modele_chiffre, ligne.iv);
          etat.empreinteLisible = true;
        } catch {
          /* Modèle illisible : l'Admin devra réinitialiser puis ré-enrôler. */
        }
      }
    }
  }
  return etats;
}

/** Modalités biométriques disponibles pour un employé, avec leur lisibilité. */
export async function listerModalitesBiometrie(
  utilisateurId: string,
): Promise<EtatModalitesBiometrie> {
  const lignes = await query<{
    utilisateur_id: string;
    type: "visage" | "empreinte";
    modele_chiffre: string;
    iv: string;
  }>(
    `SELECT utilisateur_id, type, modele_chiffre, iv
       FROM biometries
      WHERE utilisateur_id = ?
      ORDER BY cree_le DESC`,
    [utilisateurId],
  );
  const etats = await etatsDepuisLignes(lignes);
  return (
    etats[utilisateurId] ?? {
      visage: false,
      empreinte: false,
      visageLisible: false,
      empreinteLisible: false,
    }
  );
}

/** État de toutes les biométries, pour l'affichage Admin en une seule passe. */
export async function listerEtatsBiometries(): Promise<Record<string, EtatModalitesBiometrie>> {
  const lignes = await query<{
    utilisateur_id: string;
    type: "visage" | "empreinte";
    modele_chiffre: string;
    iv: string;
  }>(
    `SELECT utilisateur_id, type, modele_chiffre, iv
       FROM biometries
      ORDER BY cree_le DESC`,
  );
  return etatsDepuisLignes(lignes);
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
    let modele: ModeleBiometrie;
    try {
      modele = await dechiffrerModele<ModeleBiometrie>(ligne.modele_chiffre, ligne.iv);
    } catch {
      /* Un modèle illisible ne doit pas bloquer l'identification des autres. */
      continue;
    }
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
    let modele: ModeleBiometrie;
    try {
      modele = await dechiffrerModele<ModeleBiometrie>(ligne.modele_chiffre, ligne.iv);
    } catch {
      /* Un modèle illisible ne doit pas bloquer l'identification des autres. */
      continue;
    }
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
  if (import.meta.env.PROD && sante.mode === "simulation") {
    return {
      ok: false,
      message:
        "Agent en mode simulation : l'identification par empreinte est refusée en production.",
      tentative: false,
    };
  }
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
  await exigerAdmin();
  const utilisateurs = await query<{ role: string }>(
    "SELECT role FROM utilisateurs WHERE id = ?",
    [utilisateurId],
  );
  if (!utilisateurs.length || utilisateurs[0].role !== "employe") {
    throw new Error("Employé introuvable.");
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
