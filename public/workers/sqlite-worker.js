/**
 * RHConnect Lite — base locale réelle (SQLite WASM + OPFS SAHPool) dans un Web Worker.
 *
 * Tous les accès à la base passent par ce worker : l'OPFS SAHPool exige un
 * Web Worker et une seule instance par origine (un seul onglet PWA à la fois).
 *
 * Protocole : { id, action, params } -> { id, ok, result } | { id, ok:false, error }
 */

import sqlite3InitModule from "/vendor/sqlite/sqlite3.mjs";

const NOM_BASE = "/presence-local.db";
const SCHEMA_VERSION = "7";

let sqlite3 = null;
let poolUtil = null;
let db = null;
let promesseInit = null;

/* Sauvegarde en mémoire de la base précédente, utilisée pour annuler un import
   de restauration tant que la vérification n'est pas terminée. */
let snapshotRestauration = null;

const ENTETE_SQLITE = "SQLite format 3\u0000";

function estBaseSqlite(octets) {
  if (!octets || octets.length < 100) return false;
  let entete = "";
  for (let index = 0; index < ENTETE_SQLITE.length; index += 1) {
    entete += String.fromCharCode(octets[index]);
  }
  return entete === ENTETE_SQLITE;
}

const SCHEMA = `
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS meta (
    cle    TEXT PRIMARY KEY,
    valeur TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS configuration (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    spreadsheet_id TEXT NOT NULL,
    sheet_url      TEXT NOT NULL DEFAULT '',
    sheet_name     TEXT NOT NULL,
    type_appareil  TEXT NOT NULL CHECK (type_appareil IN ('mobile', 'pc', 'pc-empreinte')),
    cree_le        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS utilisateurs (
    id                  TEXT PRIMARY KEY,
    nom                 TEXT NOT NULL DEFAULT '',
    prenom              TEXT NOT NULL DEFAULT '',
    matricule           TEXT UNIQUE,
    email               TEXT NOT NULL UNIQUE,
    photo               TEXT,
    pass_hash           TEXT NOT NULL,
    sel                 TEXT NOT NULL,
    role                TEXT NOT NULL CHECK (role IN ('admin', 'employe')),
    poste_id            TEXT REFERENCES postes(id),
    statut_biometrie    TEXT NOT NULL DEFAULT 'non_enrole'
                        CHECK (statut_biometrie IN ('non_enrole', 'enrole')),
    code_activation_hash TEXT,
    actif               INTEGER NOT NULL DEFAULT 1,
    cree_le             TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS postes (
    id            TEXT PRIMARY KEY,
    libelle       TEXT NOT NULL UNIQUE,
    heure_arrivee TEXT NOT NULL DEFAULT '07:30',
    debut_pause   TEXT NOT NULL DEFAULT '12:00',
    fin_pause     TEXT NOT NULL DEFAULT '14:00',
    heure_depart  TEXT NOT NULL DEFAULT '17:30',
    actif         INTEGER NOT NULL DEFAULT 1,
    cree_le       TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS badges (
    id             TEXT PRIMARY KEY,
    utilisateur_id TEXT NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    jeton_hash     TEXT NOT NULL UNIQUE,
    payload_qr     TEXT NOT NULL,
    actif          INTEGER NOT NULL DEFAULT 1,
    cree_le        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS biometries (
    id             TEXT PRIMARY KEY,
    utilisateur_id TEXT NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
    type           TEXT NOT NULL CHECK (type IN ('visage', 'empreinte')),
    modele_chiffre TEXT NOT NULL,
    iv             TEXT NOT NULL,
    lecteur_id     TEXT NOT NULL DEFAULT '',
    cree_le        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pointages (
    id            TEXT PRIMARY KEY,
    utilisateur_id TEXT NOT NULL REFERENCES utilisateurs(id),
    type          TEXT NOT NULL CHECK (type IN ('arrivee', 'pause', 'reprise', 'depart')),
    detected_at   TEXT NOT NULL,
    methode       TEXT NOT NULL,
    identite      TEXT NOT NULL DEFAULT '',
    date_max_vue  TEXT NOT NULL,
    statut_sync   TEXT NOT NULL DEFAULT 'en_attente'
                  CHECK (statut_sync IN ('en_attente', 'sync', 'erreur')),
    statut_validation TEXT NOT NULL DEFAULT 'aucun'
                  CHECK (statut_validation IN ('aucun', 'a_valider', 'valide', 'rejete')),
    photo_capture TEXT,
    sheet_ligne_id TEXT,
    cree_le       TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pointages_date ON pointages(detected_at DESC);

  CREATE TABLE IF NOT EXISTS sync_queue (
    pointage_id        TEXT PRIMARY KEY REFERENCES pointages(id) ON DELETE CASCADE,
    tentatives         INTEGER NOT NULL DEFAULT 0,
    dernier_erreur     TEXT NOT NULL DEFAULT '',
    synced_at          TEXT,
    prochaine_tentative TEXT
  );

  CREATE TABLE IF NOT EXISTS journal (
    id     TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    cible  TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    date   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_journal_date ON journal(date DESC);

  /* Notifications persistantes : une ligne par retard constaté (id = pointage). */
  CREATE TABLE IF NOT EXISTS notifications (
    id             TEXT PRIMARY KEY,
    titre          TEXT NOT NULL,
    detail         TEXT NOT NULL DEFAULT '',
    horodatage     TEXT NOT NULL,
    retard_minutes INTEGER NOT NULL DEFAULT 0,
    lu             INTEGER NOT NULL DEFAULT 0,
    cree_le        TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_date ON notifications(cree_le DESC);

  /* Ids supprimés volontairement : ils ne doivent pas réapparaître au rechargement. */
  CREATE TABLE IF NOT EXISTS notifications_exclues (
    id TEXT PRIMARY KEY
  );
`;

/**
 * Migration v5 → v6 : l'ancien cache de licence est remplacé par de simples
 * clés `meta`. Les données utiles (horloge, compteur, connexion Sheets) sont
 * conservées ; la table `licence` et son code client disparaissent.
 */
function migrerDepuisLicence() {
  const tables = db.selectObjects(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  ).map(ligne => ligne.name);
  if (!tables.includes("licence")) return;

  const anciennes = db.selectObjects("SELECT * FROM licence LIMIT 1");
  const ligne = anciennes[0];
  if (ligne) {
    const paires = {
      date_max_vue: ligne.date_max_vue,
      heure_serveur_sync: ligne.heure_serveur_sync,
      compteur_non_sync: String(ligne.compteur_non_sync ?? 0),
      derniere_connexion_sheets: ligne.derniere_connexion_sheets,
    };
    for (const [cle, valeur] of Object.entries(paires)) {
      if (valeur === null || valeur === undefined) continue;
      db.exec({
        sql: "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
        bind: [cle, String(valeur)],
      });
    }
  }
  db.exec("DROP TABLE licence");
}

function migrer() {
  const colonnesFile = db.selectObjects("PRAGMA table_info(sync_queue)").map(ligne => ligne.name);
  if (!colonnesFile.includes("prochaine_tentative")) {
    db.exec("ALTER TABLE sync_queue ADD COLUMN prochaine_tentative TEXT");
  }

  /* Horaires par poste : ajout sur une base déjà installée sans perte de données. */
  const colonnesPostes = db.selectObjects("PRAGMA table_info(postes)").map(ligne => ligne.name);
  const horaires = {
    heure_arrivee: "07:30",
    debut_pause: "12:00",
    fin_pause: "14:00",
    heure_depart: "17:30",
  };
  for (const [colonne, valeur] of Object.entries(horaires)) {
    if (!colonnesPostes.includes(colonne)) {
      db.exec(
        `ALTER TABLE postes ADD COLUMN ${colonne} TEXT NOT NULL DEFAULT '${valeur}'`,
      );
    }
  }

  /* Photo de référence de l'employé et validation photo des pointages badge. */
  const colonnesUtilisateurs = db.selectObjects("PRAGMA table_info(utilisateurs)").map(ligne => ligne.name);
  if (!colonnesUtilisateurs.includes("photo")) {
    db.exec("ALTER TABLE utilisateurs ADD COLUMN photo TEXT");
  }
  const colonnesPointages = db.selectObjects("PRAGMA table_info(pointages)").map(ligne => ligne.name);
  if (!colonnesPointages.includes("statut_validation")) {
    db.exec(
      "ALTER TABLE pointages ADD COLUMN statut_validation TEXT NOT NULL DEFAULT 'aucun'",
    );
  }
  if (!colonnesPointages.includes("photo_capture")) {
    db.exec("ALTER TABLE pointages ADD COLUMN photo_capture TEXT");
  }

  /* Matricule automatique : attribution aux comptes existants et correction des pointages déjà écrits. */
  db.exec(`
    UPDATE utilisateurs
       SET matricule = 'RHCL-' || strftime('%Y', 'now') || '-' || upper(hex(randomblob(6)))
     WHERE matricule IS NULL OR trim(matricule) = '';
  `);
  db.exec(`
    UPDATE pointages
       SET identite = replace(identite, 'SANS-MATRICULE', u.matricule)
      FROM utilisateurs u
     WHERE pointages.utilisateur_id = u.id
       AND pointages.identite LIKE 'SANS-MATRICULE%'
       AND u.matricule IS NOT NULL
       AND trim(u.matricule) <> '';
  `);

  /* Une seule biométrie par employé et par modalité : purge des doublons
     historiques (le modèle le plus récent est conservé) puis index unique. */
  db.exec(`
    DELETE FROM biometries
     WHERE rowid NOT IN (
       SELECT MAX(rowid) FROM biometries GROUP BY utilisateur_id, type
     );
  `);
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_biometries_utilisateur_type ON biometries(utilisateur_id, type)",
  );

  /* Le statut « enrôlé » exige désormais les deux modalités réelles. */
  db.exec(`
    UPDATE utilisateurs
       SET statut_biometrie = CASE
         WHEN EXISTS (
           SELECT 1 FROM biometries bv
            WHERE bv.utilisateur_id = utilisateurs.id AND bv.type = 'visage'
         ) AND EXISTS (
           SELECT 1 FROM biometries be
            WHERE be.utilisateur_id = utilisateurs.id AND be.type = 'empreinte'
         ) THEN 'enrole' ELSE 'non_enrole'
       END
     WHERE role = 'employe';
  `);

  db.exec({
    sql: "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    bind: ["schema_version", SCHEMA_VERSION],
  });
}

/**
 * Ouvre la base importée, applique le schéma et les migrations, puis vérifie
 * son intégrité. Toute erreur remonte pour déclencher le retour au snapshot.
 */
function ouvrirBaseImportee() {
  db = new poolUtil.OpfsSAHPoolDb(NOM_BASE);
  db.exec(SCHEMA);
  migrerDepuisLicence();
  migrer();

  const integrite = db.selectObjects("PRAGMA integrity_check");
  const resultat = String(integrite[0]?.integrity_check ?? "").toLowerCase();
  if (integrite.length !== 1 || resultat !== "ok") {
    throw new Error(`Base importée corrompue : ${resultat || "intégrité inconnue"}.`);
  }
  return db;
}

async function initialiser() {
  if (db) {
    return {
      version: sqlite3.version.libVersion,
      base: NOM_BASE,
      moteur: "SQLite WASM",
      stockage: "OPFS SAHPool",
      schema: SCHEMA_VERSION,
    };
  }

  sqlite3 = await sqlite3InitModule({
    locateFile: (fichier) => `/vendor/sqlite/${fichier}`,
    print: () => {},
    printErr: (message) => console.warn("[sqlite]", message),
  });

  if (!sqlite3.oo1) {
    throw new Error("SQLite WASM n'a pas exposé l'API oo1 (version incompatible).");
  }
  if (!sqlite3.capi.sqlite3_libversion) {
    throw new Error("SQLite WASM n'est pas initialisé.");
  }

  poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: "opfs-sahpool" });
  db = new poolUtil.OpfsSAHPoolDb(NOM_BASE);
  db.exec(SCHEMA);
  migrerDepuisLicence();
  migrer();

  return {
    version: sqlite3.version.libVersion,
    base: NOM_BASE,
    moteur: "SQLite WASM",
    stockage: "OPFS SAHPool",
    schema: SCHEMA_VERSION,
  };
}

function lier(params) {
  return Array.isArray(params.bind) ? params.bind : [];
}

async function traiter(message) {
  const { action, params = {} } = message;

  switch (action) {
    case "init":
      if (!promesseInit) {
        promesseInit = initialiser().catch((erreur) => {
          promesseInit = null;
          throw erreur;
        });
      }
      return promesseInit;

    case "query":
      await traiter({ action: "init" });
      return db.selectObjects(params.sql, lier(params));

    case "run":
      await traiter({ action: "init" });
      db.exec({ sql: params.sql, bind: lier(params) });
      return { changes: db.changes() };

    case "exec":
      await traiter({ action: "init" });
      db.exec(params.sql);
      return { ok: true };

    /**
     * Transaction tout-ou-rien utilisée par le wizard de configuration.
     * Un SAVEPOINT permet d'imbriquer sans casser une transaction en cours.
     */
    case "transaction": {
      await traiter({ action: "init" });
      const nom = `rhcl_${Math.random().toString(36).slice(2)}`;
      const etapes = Array.isArray(params.sqls) ? params.sqls : [];
      db.exec(`SAVEPOINT ${nom}`);
      try {
        for (const etape of etapes) {
          db.exec({ sql: etape.sql, bind: Array.isArray(etape.bind) ? etape.bind : [] });
        }
        db.exec(`RELEASE ${nom}`);
        return { ok: true, etapes: etapes.length };
      } catch (erreur) {
        try {
          db.exec(`ROLLBACK TO ${nom}`);
          db.exec(`RELEASE ${nom}`);
        } catch {
          // La base reste dans son état antérieur au SAVEPOINT.
        }
        throw erreur;
      }
    }

    case "exportFile": {
      await traiter({ action: "init" });
      const octets = poolUtil.exportFile(NOM_BASE);
      return { bytes: Array.from(octets), nom: "presence-local.db" };
    }

    case "importFile": {
      const octets = new Uint8Array(params.bytes || []);
      if (!octets.length) throw new Error("Fichier de base vide.");
      if (!estBaseSqlite(octets)) {
        throw new Error("Ce fichier n'est pas une sauvegarde SQLite valide (.db).");
      }

      await traiter({ action: "init" });

      /* La première sauvegarde de la session sert de point de retour tant que
         la restauration n'est pas validée par l'utilisateur. */
      if (!snapshotRestauration) {
        try {
          snapshotRestauration = await poolUtil.exportFile(NOM_BASE);
        } catch {
          snapshotRestauration = null;
        }
      }

      if (db) {
        db.close();
        db = null;
      }

      try {
        await poolUtil.importDb(NOM_BASE, octets);
        ouvrirBaseImportee();

        /* Le poste ne doit pas être considéré comme installé avant le test
           final du Google Sheet et de la conformité. */
        if (params.marquerRestauration) {
          db.exec({
            sql: "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
            bind: ["etat_installation", "restauration_en_attente"],
          });
        }

        return { ok: true, restaurationEnAttente: Boolean(params.marquerRestauration) };
      } catch (erreur) {
        if (db) {
          try {
            db.close();
          } catch {
            // La base sera remplacée juste après.
          }
          db = null;
        }

        try {
          if (snapshotRestauration) {
            await poolUtil.importDb(NOM_BASE, snapshotRestauration);
          } else {
            poolUtil.unlink(NOM_BASE);
          }
          ouvrirBaseImportee();
        } catch (retour) {
          throw new Error(
            `${erreur.message || erreur} · Le retour à la base précédente a échoué : ${
              retour.message || retour
            }`,
          );
        }
        throw erreur;
      }
    }

    case "annulerImport": {
      await traiter({ action: "init" });
      if (!snapshotRestauration) {
        throw new Error("Aucune sauvegarde temporaire à restaurer.");
      }
      const snapshot = snapshotRestauration;
      if (db) {
        db.close();
        db = null;
      }
      await poolUtil.importDb(NOM_BASE, snapshot);
      snapshotRestauration = null;
      ouvrirBaseImportee();
      return { ok: true };
    }

    case "confirmerImport": {
      snapshotRestauration = null;
      return { ok: true };
    }

    case "vider": {
      await traiter({ action: "init" });
      db.exec(`
        DELETE FROM journal;
        DELETE FROM sync_queue;
        DELETE FROM pointages;
        DELETE FROM notifications;
        DELETE FROM notifications_exclues;
        DELETE FROM biometries;
        DELETE FROM badges;
        DELETE FROM utilisateurs;
        DELETE FROM postes;
        DELETE FROM configuration;
        DELETE FROM meta WHERE cle <> 'schema_version';
      `);
      return { ok: true };
    }

    default:
      throw new Error(`Action inconnue : ${action}`);
  }
}

self.onmessage = async (evenement) => {
  const message = evenement.data || {};
  const { id } = message;

  try {
    const resultat = await traiter(message);
    self.postMessage({ id, ok: true, result: resultat });
  } catch (erreur) {
    self.postMessage({
      id,
      ok: false,
      error: String((erreur && erreur.message) || erreur),
    });
  }
};
