/**
 * État local du poste, sans code client ni licence.
 *
 * Les seules données conservées sont des méta-données SQLite : dernière heure
 * serveur connue (anti-recul d'horloge), compteur de pointages non
 * synchronisés et dernière connexion Google Sheets confirmée.
 */

import { lireMeta, query, type EtapeTransaction } from "./db";

const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;
const MAX_POINTAGES_NON_SYNC = 50;

export interface EtatPoste {
  date_max_vue: string;
  heure_serveur_sync: string | null;
  compteur_non_sync: number;
  derniere_connexion_sheets: string | null;
}

export interface EtatAntiTriche {
  ok: boolean;
  raison?: "horloge_reculee" | "file_saturee";
  message: string;
  date_max_vue: string;
  heure_serveur_sync: string | null;
  compteur_non_sync: number;
}

/** Instruction SQLite mettant à jour une clé de meta. */
export function etapeMeta(cle: string, valeur: string): EtapeTransaction {
  return {
    sql: "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    bind: [cle, valeur],
  };
}

/** Initialise les méta-données lors de l'installation. */
export function etapesEtatInitial(maintenant: string): EtapeTransaction[] {
  return [
    etapeMeta("date_max_vue", maintenant),
    etapeMeta("heure_serveur_sync", maintenant),
    etapeMeta("compteur_non_sync", "0"),
    etapeMeta("derniere_connexion_sheets", maintenant),
  ];
}

/** Enregistre une connexion Sheets réussie et libère le compteur local. */
export function etapesConnexion(
  heureServeur: string,
  maintenant: string,
  nombrePoints: number,
): EtapeTransaction[] {
  return [
    etapeMeta("derniere_connexion_sheets", maintenant),
    etapeMeta("heure_serveur_sync", heureServeur),
    {
      sql: `INSERT INTO meta (cle, valeur) VALUES ('date_max_vue', ?)
            ON CONFLICT(cle) DO UPDATE SET valeur =
              CASE WHEN excluded.valeur > meta.valeur THEN excluded.valeur ELSE meta.valeur END`,
      bind: [heureServeur],
    },
    {
      sql: `INSERT INTO meta (cle, valeur) VALUES ('compteur_non_sync', ?)
            ON CONFLICT(cle) DO UPDATE SET valeur =
              CAST(MAX(0, CAST(meta.valeur AS INTEGER) - CAST(excluded.valeur AS INTEGER)) AS TEXT)`,
      bind: [String(nombrePoints)],
    },
  ];
}

/** Incrémente le compteur local dans la même transaction que le pointage. */
export function etapeIncrementerFile(): EtapeTransaction {
  return {
    sql: `INSERT INTO meta (cle, valeur) VALUES ('compteur_non_sync', '1')
          ON CONFLICT(cle) DO UPDATE SET valeur = CAST(CAST(meta.valeur AS INTEGER) + 1 AS TEXT)`,
    bind: [],
  };
}

/**
 * Décrémente le compteur quand un pointage quitte la file sans jamais atteindre
 * le Google Sheet (rejet Admin d'un pointage encore non synchronisé).
 */
export function etapeDecrementerFile(): EtapeTransaction {
  return {
    sql: `INSERT INTO meta (cle, valeur) VALUES ('compteur_non_sync', '0')
          ON CONFLICT(cle) DO UPDATE SET valeur =
            CAST(MAX(0, CAST(meta.valeur AS INTEGER) - 1) AS TEXT)`,
    bind: [],
  };
}

/** Lit l'état complet affiché dans le diagnostic et les paramètres. */
export async function lireEtatPoste(): Promise<EtatPoste> {
  const [dateMaxVue, heureServeurSync, compteur, derniereConnexion] = await Promise.all([
    lireMeta("date_max_vue"),
    lireMeta("heure_serveur_sync"),
    lireMeta("compteur_non_sync"),
    lireMeta("derniere_connexion_sheets"),
  ]);
  return {
    date_max_vue: dateMaxVue || new Date().toISOString(),
    heure_serveur_sync: heureServeurSync || null,
    compteur_non_sync: Number(compteur) || 0,
    derniere_connexion_sheets: derniereConnexion || null,
  };
}

/** Contrôle local appliqué avant chaque pointage. Aucun appel réseau, aucun code. */
export async function verifierAntiTriche(): Promise<EtatAntiTriche> {
  const etat = await lireEtatPoste();
  const base: EtatAntiTriche = {
    ok: true,
    message: "Pointage autorisé.",
    ...etat,
  };

  const heures = [etat.date_max_vue, etat.heure_serveur_sync]
    .filter((valeur): valeur is string => Boolean(valeur))
    .map(valeur => new Date(valeur).getTime())
    .filter(valeur => Number.isFinite(valeur));
  const heureConnueMax = heures.length ? Math.max(...heures) : 0;

  if (heureConnueMax - Date.now() > TOLERANCE_HORLOGE_MS) {
    return {
      ...base,
      ok: false,
      raison: "horloge_reculee",
      message: "L'horloge du poste est en retard par rapport aux heures serveur connues.",
    };
  }
  if (etat.compteur_non_sync >= MAX_POINTAGES_NON_SYNC) {
    return {
      ...base,
      ok: false,
      raison: "file_saturee",
      message: `Trop de pointages non synchronisés (${MAX_POINTAGES_NON_SYNC}). Synchronisez le poste avant de continuer.`,
    };
  }
  return base;
}

/** Blocage global : uniquement les contrôles locaux, sans licence ni délai code. */
export async function estBloque(): Promise<{
  bloque: boolean;
  raison?: string;
  message: string;
}> {
  const etat = await verifierAntiTriche();
  if (!etat.ok) return { bloque: true, raison: etat.raison, message: etat.message };
  return { bloque: false, message: "Application autorisée." };
}

/** Compatibilité diagnostic : le compteur est lu dans meta, pas dans une table licence. */
export async function lireCompteurNonSync(): Promise<number> {
  const lignes = await query<{ valeur: string }>(
    "SELECT valeur FROM meta WHERE cle = 'compteur_non_sync'",
  );
  return Number(lignes[0]?.valeur) || 0;
}
