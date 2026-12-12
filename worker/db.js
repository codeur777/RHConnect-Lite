/**
 * Stockage D1 du Worker Cloudflare.
 *
 * Même contrat que `server/store.js` : une seule API sert plusieurs clients,
 * chaque poste envoie un jeton d'installation automatique et le serveur ne
 * conserve que son empreinte SHA-256. Les pointages et l'export sont filtrés
 * par installation, jamais par une configuration globale.
 *
 * Toutes les fonctions sont asynchrones car D1 est une base distante.
 */

import { chiffrerSecret, dechiffrerSecret } from "./chiffrement.js";

const FORMAT_JETON = /^[A-Za-z0-9_-]{32,128}$/;
const PREFIXE_CHIFFRE = "v1:";

function estChiffre(valeur) {
  return typeof valeur === "string" && valeur.startsWith(PREFIXE_CHIFFRE);
}

/**
 * Chiffre une information de configuration avant son écriture dans D1.
 * Sans `CLE_CHIFFREMENT` (développement uniquement), la valeur reste en clair :
 * la production ne peut de toute façon pas écrire dans Google sans cette clé.
 */
async function protegerConfiguration(env, valeur, champ) {
  if (estChiffre(valeur)) return valeur;
  if (!env.CLE_CHIFFREMENT) {
    console.warn(`[chiffrement] CLE_CHIFFREMENT manquant : ${champ} stocké en clair.`);
    return String(valeur);
  }
  return chiffrerSecret(env.CLE_CHIFFREMENT, String(valeur));
}

/** Déchiffre une valeur ; les anciennes lignes en clair restent lisibles. */
async function revelerConfiguration(env, valeur, champ) {
  if (!estChiffre(valeur)) return valeur;
  if (!env.CLE_CHIFFREMENT) {
    throw new Error(`CLE_CHIFFREMENT manquant : configuration ${champ} illisible.`);
  }
  try {
    return await dechiffrerSecret(env.CLE_CHIFFREMENT, valeur);
  } catch {
    throw new Error(`Configuration ${champ} illisible ou modifiée.`);
  }
}

/** Format d'un jeton d'installation généré par le poste (base64url de 32 octets). */
export function jetonValide(jeton) {
  return typeof jeton === "string" && FORMAT_JETON.test(jeton);
}

/** Empreinte SHA-256 hexadécimale du jeton ; le jeton en clair n'est jamais stocké. */
export async function hashJeton(jeton) {
  const empreinte = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(jeton)));
  return [...new Uint8Array(empreinte)].map(octet => octet.toString(16).padStart(2, "0")).join("");
}

async function lireConfiguration(env) {
  return (
    (await env.DB.prepare(
      `SELECT spreadsheet_id, sheet_name, type_appareil, derniere_connexion_sheets
         FROM configuration WHERE id = 1`,
    ).first()) ?? null
  );
}

/** Installation associée au jeton envoyé par le poste, ou null. */
export async function lireInstallationParJeton(env, jeton) {
  if (!jetonValide(jeton)) return null;
  const empreinte = await hashJeton(jeton);
  const ligne =
    (await env.DB.prepare(
      `SELECT id, jeton_hash, spreadsheet_id, sheet_name, type_appareil,
              derniere_connexion_sheets, cree_le, maj_le
         FROM installations WHERE jeton_hash = ?`,
    )
      .bind(empreinte)
      .first()) ?? null;
  if (!ligne) return null;

  const installation = {
    ...ligne,
    spreadsheet_id: await revelerConfiguration(env, ligne.spreadsheet_id, "de l'identifiant du classeur"),
    sheet_name: await revelerConfiguration(env, ligne.sheet_name, "du nom de l'onglet"),
  };

  /* Une installation configurée avant le chiffrement est convertie à sa
     première lecture : aucun classeur ni pointage n'est perdu. */
  if (env.CLE_CHIFFREMENT && (!estChiffre(ligne.spreadsheet_id) || !estChiffre(ligne.sheet_name))) {
    try {
      await env.DB.prepare(
        "UPDATE installations SET spreadsheet_id = ?, sheet_name = ? WHERE id = ?",
      )
        .bind(
          await protegerConfiguration(env, installation.spreadsheet_id, "de l'identifiant du classeur"),
          await protegerConfiguration(env, installation.sheet_name, "du nom de l'onglet"),
          ligne.id,
        )
        .run();
    } catch (erreur) {
      console.error("[chiffrement] migration de l'installation impossible", erreur);
    }
  }

  return installation;
}

/**
 * Un poste installé avant le multi-client n'a pas encore de jeton. S'il est le
 * premier à se connecter et qu'aucune installation n'existe, il récupère le
 * classeur historique. Aucune donnée n'est perdue.
 */
export async function revendiquerConfigurationLegacee(env, jeton) {
  if (!jetonValide(jeton)) return null;
  const existante = await lireInstallationParJeton(env, jeton);
  if (existante) return existante;

  const compteur = await env.DB.prepare("SELECT COUNT(*) AS n FROM installations").first();
  if (Number(compteur?.n || 0) > 0) return null;

  const ancienne = await lireConfiguration(env);
  if (!ancienne) return null;

  const maintenant = new Date().toISOString();
  const empreinte = await hashJeton(jeton);
  const spreadsheetId = await revelerConfiguration(
    env,
    ancienne.spreadsheet_id,
    "de l'identifiant du classeur historique",
  );
  const sheetName = await revelerConfiguration(
    env,
    ancienne.sheet_name,
    "du nom de l'onglet historique",
  );
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO installations
         (id, jeton_hash, spreadsheet_id, sheet_name, type_appareil,
          derniere_connexion_sheets, cree_le, maj_le)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      empreinte,
      await protegerConfiguration(env, spreadsheetId, "de l'identifiant du classeur"),
      await protegerConfiguration(env, sheetName, "du nom de l'onglet"),
      ancienne.type_appareil,
      ancienne.derniere_connexion_sheets || maintenant,
      maintenant,
      maintenant,
    ),
    /* Les pointages antérieurs au multi-client appartiennent au classeur
       historique, donc à la première installation qui le récupère. */
    env.DB.prepare(
      "UPDATE pointages_sync SET installation_hash = ? WHERE installation_hash = ''",
    ).bind(empreinte),
    env.DB.prepare(
      "UPDATE evenements_sync SET installation_hash = ? WHERE installation_hash = ''",
    ).bind(empreinte),
    env.DB.prepare(
      "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)",
    ).bind(
      crypto.randomUUID(),
      "installation_legacy_recuperee",
      spreadsheetId,
      `jeton=${empreinte.slice(0, 12)} · onglet=${sheetName}`,
      maintenant,
    ),
  ]);

  return lireInstallationParJeton(env, jeton);
}

/** Enregistre (ou remplace) le classeur d'une installation après test réel. */
export async function configurerInstallation(
  env,
  jeton,
  { spreadsheetId, sheetName, typeAppareil, prouverConnexion = true },
) {
  if (!jetonValide(jeton)) throw new Error("Jeton d'installation invalide.");
  const maintenant = new Date().toISOString();
  const empreinte = await hashJeton(jeton);
  const connexion = prouverConnexion ? maintenant : null;
  /* Les deux identifiants qui pilotent les écritures Google sont chiffrés
     avant d'entrer dans D1 : une modification de la base rend la ligne
     indéchiffrable (AES-GCM authentifie chaque valeur). */
  const spreadsheetIdChiffre = await protegerConfiguration(
    env,
    spreadsheetId,
    "de l'identifiant du classeur",
  );
  const sheetNameChiffre = await protegerConfiguration(env, sheetName, "du nom de l'onglet");

  await env.DB.prepare(
    `INSERT INTO installations
       (id, jeton_hash, spreadsheet_id, sheet_name, type_appareil,
        derniere_connexion_sheets, cree_le, maj_le)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(jeton_hash) DO UPDATE SET
       spreadsheet_id = excluded.spreadsheet_id,
       sheet_name = excluded.sheet_name,
       type_appareil = excluded.type_appareil,
       derniere_connexion_sheets =
         COALESCE(excluded.derniere_connexion_sheets, installations.derniere_connexion_sheets),
       maj_le = excluded.maj_le`,
  )
    .bind(
      crypto.randomUUID(),
      empreinte,
      spreadsheetIdChiffre,
      sheetNameChiffre,
      typeAppareil,
      connexion,
      maintenant,
      maintenant,
    )
    .run();

  await journaliser(
    env,
    "classeur_configure",
    spreadsheetId,
    `jeton=${empreinte.slice(0, 12)} · onglet=${sheetName} · appareil=${typeAppareil} · ecriture_prouvee=${prouverConnexion}`,
  );
  return lireInstallationParJeton(env, jeton);
}

/** Date de la dernière preuve de connexion Google Sheets pour cette installation. */
export async function marquerConnexionInstallation(env, jetonHash) {
  const maintenant = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE installations SET derniere_connexion_sheets = ?, maj_le = ? WHERE jeton_hash = ?",
  )
    .bind(maintenant, maintenant, jetonHash)
    .run();
  return maintenant;
}

/** IDs déjà écrits pour cette installation uniquement. */
export async function idsDejaSynchronises(env, ids, jetonHash) {
  const trouves = new Set();
  /* D1 limite à 100 paramètres liés par requête : on interroge par paquets. */
  for (let debut = 0; debut < ids.length; debut += 90) {
    const lot = ids.slice(debut, debut + 90);
    if (!lot.length) continue;
    const marques = lot.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id FROM pointages_sync
        WHERE installation_hash = ? AND id IN (${marques})`,
    )
      .bind(jetonHash, ...lot)
      .all();
    for (const ligne of results || []) trouves.add(ligne.id);
  }
  return trouves;
}

/**
 * Enregistre les lignes effectivement écrites, rattachées à leur installation.
 * Chaque pointage produit deux instructions (pointage + événement) : on découpe
 * par paquets de 50 pour rester loin des limites de lot de D1.
 */
export async function enregistrerPointagesRecus(env, lignes, jetonHash) {
  if (!lignes.length) return 0;
  const maintenant = new Date().toISOString();
  let ecrit = 0;

  for (let debut = 0; debut < lignes.length; debut += 50) {
    const lot = lignes.slice(debut, debut + 50);
    const instructions = [];
    const indexInsertions = [];

    for (const ligne of lot) {
      indexInsertions.push(instructions.length);
      instructions.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO pointages_sync
             (id, horodatage, poste, site, type, methode, identite, statut, synchronise_le,
              sheet_ligne_id, installation_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          ligne.id,
          ligne.horodatage,
          ligne.poste || "",
          ligne.site || "",
          ligne.type,
          ligne.methode,
          ligne.identite,
          ligne.statut || "present",
          maintenant,
          ligne.sheet_ligne_id || null,
          jetonHash,
        ),
      );
      instructions.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO evenements_sync
             (id, type, detected_at, sheet_statut, sync_le, cree_le, installation_hash)
           VALUES (?, ?, ?, 'synchronise', ?, ?, ?)`,
        ).bind(ligne.id, ligne.type, ligne.horodatage, maintenant, maintenant, jetonHash),
      );
    }

    const resultats = await env.DB.batch(instructions);
    ecrit += indexInsertions.reduce(
      (total, index) => total + Number(resultats[index]?.meta?.changes || 0),
      0,
    );
  }

  return ecrit;
}

/**
 * Supprime de D1 un pointage synchronisé de cette installation (rejet Admin).
 * La ligne Google Sheet est supprimée séparément par `traiterValidation`.
 */
export async function supprimerPointageRecu(env, id, jetonHash) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pointages_sync WHERE id = ? AND installation_hash = ?").bind(
      id,
      jetonHash,
    ),
    env.DB.prepare("DELETE FROM evenements_sync WHERE id = ? AND installation_hash = ?").bind(
      id,
      jetonHash,
    ),
  ]);
}

/** Lignes A:I de cette installation seulement. */
export async function listerPointagesRecus(env, jetonHash, limite = 5000) {
  const { results } = await env.DB.prepare(
    `SELECT horodatage AS "Horodatage", poste AS "Poste", type AS "Type",
            methode AS "Méthode", identite AS "Identité", statut AS "Statut",
            id AS "ID", synchronise_le AS "Synchronisé le", site AS "Site"
       FROM pointages_sync
      WHERE installation_hash = ?
      ORDER BY horodatage DESC
      LIMIT ?`,
  )
    .bind(jetonHash, limite)
    .all();
  return results || [];
}

/** Compte de service déjà attribué à ce classeur, ou null. */
export async function lireAffectationCompte(env, spreadsheetId) {
  return (
    (await env.DB.prepare(
      "SELECT spreadsheet_id, fichier, email, cree_le FROM affectations_comptes WHERE spreadsheet_id = ?",
    )
      .bind(spreadsheetId)
      .first()) ?? null
  );
}

/** Nombre de classeurs déjà confiés à chaque identifiant de clé. */
export async function compterAffectationsParFichier(env) {
  const { results } = await env.DB.prepare(
    "SELECT fichier, COUNT(*) AS n FROM affectations_comptes GROUP BY fichier",
  ).all();
  return new Map((results || []).map(ligne => [ligne.fichier, Number(ligne.n)]));
}

/**
 * Attribue un compte de service à un classeur, une seule fois. Le choix est le
 * compte le moins utilisé ; l'affectation n'est jamais modifiée ensuite.
 */
export async function attribuerCompte(env, spreadsheetId, comptes) {
  const existante = await lireAffectationCompte(env, spreadsheetId);
  if (existante) return existante;
  if (!comptes.length) return null;

  const comptages = await compterAffectationsParFichier(env);
  const choisi = comptes.reduce((meilleur, compte) =>
    (comptages.get(compte.fichier) || 0) < (comptages.get(meilleur.fichier) || 0) ? compte : meilleur,
  );

  await env.DB.prepare(
    `INSERT OR IGNORE INTO affectations_comptes (spreadsheet_id, fichier, email, cree_le)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(spreadsheetId, choisi.fichier, choisi.email, new Date().toISOString())
    .run();

  await journaliser(
    env,
    "compte_service_attribue",
    spreadsheetId,
    `${choisi.email} · fichier=${choisi.fichier}`,
  );
  return lireAffectationCompte(env, spreadsheetId);
}

/** Toutes les clés de comptes de service importées (chiffrées au repos). */
export async function listerComptesService(env) {
  const { results } = await env.DB.prepare(
    "SELECT fichier, nom, email, cle_chiffree FROM comptes_service ORDER BY fichier",
  ).all();
  return results || [];
}

/** Une clé précise, ou null. */
export async function lireCompteService(env, fichier) {
  return (
    (await env.DB.prepare(
      "SELECT fichier, nom, email, cle_chiffree FROM comptes_service WHERE fichier = ?",
    )
      .bind(fichier)
      .first()) ?? null
  );
}

export async function journaliser(env, action, cible = "", detail = "") {
  await env.DB.prepare(
    "INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), action, cible, detail, new Date().toISOString())
    .run();
}

/**
 * Compteur de débit par installation (ou par IP si le jeton est invalide).
 * Remplace la Map en mémoire du serveur Node, qui ne serait pas partagée entre
 * les isolates Cloudflare.
 */
export async function compterTentative(env, cle, limite = 20, fenetre = 60_000) {
  const maintenant = Date.now();
  const etat = await env.DB.prepare("SELECT debut, compte FROM tentatives WHERE cle = ?")
    .bind(cle)
    .first();

  let compte;
  if (!etat || maintenant - Number(etat.debut) > fenetre) {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO tentatives (cle, debut, compte) VALUES (?, ?, 1)",
    )
      .bind(cle, maintenant)
      .run();
    compte = 1;
  } else {
    compte = Number(etat.compte) + 1;
    await env.DB.prepare("UPDATE tentatives SET compte = ? WHERE cle = ?").bind(compte, cle).run();
  }

  /* Nettoyage occasionnel des compteurs inactifs depuis plus d'une heure. */
  if (Math.random() < 0.01) {
    await env.DB.prepare("DELETE FROM tentatives WHERE debut < ?").bind(maintenant - 3_600_000).run();
  }

  return { compte, limite, restant: Math.max(0, limite - compte) };
}
