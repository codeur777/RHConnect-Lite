/**
 * RHConnect Lite — API locale multi-clients, code-free.
 *
 * Une seule instance peut servir plusieurs clients : chaque poste envoie un
 * jeton d'installation généré automatiquement dans l'en-tête
 * `X-RHConnect-Installation`. Le serveur ne conserve que son empreinte SHA-256
 * et l'associe au classeur Google Sheet choisi lors de la configuration.
 *
 * Le serveur écoute sur 127.0.0.1:8787 en développement ; en production il est
 * derrière le même domaine HTTPS que la PWA (proxy /api). Il n'existe aucun
 * code client, aucune licence Ed25519 et aucun registre de clients saisi.
 */

import express from "express";
import {
  configurerInstallation,
  enregistrerPointagesRecus,
  hashJeton,
  idsDejaSynchronises,
  jetonValide,
  journaliser,
  lireInstallationParJeton,
  listerPointagesRecus,
  marquerConnexionInstallation,
  revendiquerConfigurationLegacee,
} from "./store.js";
import {
  COLONNES,
  COLONNES_SYNTHESE,
  compteServiceParDefaut,
  compteServicePour,
  ecrireLignes,
  modeTestLocal,
  sansFormule,
  testerClasseur,
} from "./sheets.js";

const PORT = Number(process.env.PORT || 8787);
const EN_TETE_JETON = "x-rhconnect-installation";
const app = express();

app.disable("x-powered-by");
/* Caddy est le seul proxy, sur loopback : req.ip doit être l'IP réelle du poste,
   sinon les 100 clients partagent le même compteur de 20 requêtes/minute. */
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use("/api", (_requete, reponse, suivant) => {
  reponse.set("Cache-Control", "no-store");
  reponse.set("X-Content-Type-Options", "nosniff");
  suivant();
});

const tentatives = new Map();
/** IDs en cours d'écriture : évite deux écritures concurrentes du même pointage. */
const pointagesEnCours = new Set();
const LIMITE = 20;
const FENETRE_MS = 60_000;
const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;
const FORMAT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Statuts métier autorisés dans la colonne F du Sheet. */
const STATUTS_POINTAGE = new Set(["present", "en_pause", "absent"]);

function antiForceBrute(requete, reponse, suivant) {
  /* Le jeton d'installation identifie le poste : chaque client a son propre
     compteur, même si plusieurs postes partagent la même IP publique (NAT). */
  const jeton = String(requete.get(EN_TETE_JETON) || "").trim();
  const cle = jetonValide(jeton)
    ? `jeton:${hashJeton(jeton)}`
    : `ip:${requete.ip || "inconnu"}`;
  const maintenant = Date.now();
  const etat = tentatives.get(cle) || { debut: maintenant, count: 0 };
  if (maintenant - etat.debut > FENETRE_MS) {
    etat.debut = maintenant;
    etat.count = 0;
  }
  etat.count += 1;
  tentatives.set(cle, etat);
  if (etat.count > LIMITE) {
    reponse.status(429).json({ erreur: "trop_de_tentatives", retry_after: 60 });
    return;
  }
  suivant();
}

/**
 * Résout l'installation appelante. Le jeton n'est jamais un code saisi : il est
 * généré par le poste et transmis en en-tête HTTPS. Les données sont ensuite
 * lues/écrites avec `jeton_hash`, jamais avec une configuration globale.
 */
function installationDepuisRequete(requete, reponse) {
  const jeton = String(requete.get(EN_TETE_JETON) || "").trim();
  if (!jetonValide(jeton)) {
    reponse.status(400).json({
      erreur: "jeton_installation_invalide",
      detail: "Ce poste doit être configuré via /configurer avant de synchroniser.",
    });
    return null;
  }
  const installation = lireInstallationParJeton(jeton) || revendiquerConfigurationLegacee(jeton);
  if (!installation) {
    reponse.status(403).json({
      erreur: "installation_non_configuree",
      detail: "Renseignez le lien du Google Sheet dans /configurer.",
    });
    return null;
  }
  return installation;
}

function parametresClasseurValides(body) {
  const spreadsheetId = String(body?.spreadsheet_id || "").trim();
  const sheetName = String(body?.sheet_name || "").trim();
  const typeAppareil = String(body?.type_appareil || "").trim();
  return (
    /^[A-Za-z0-9_-]{10,150}$/.test(spreadsheetId) &&
    sheetName.length > 0 &&
    sheetName.length <= 100 &&
    ["mobile", "pc", "pc-empreinte"].includes(typeAppareil)
  )
    ? { spreadsheetId, sheetName, typeAppareil }
    : null;
}

app.get("/api/sante", (_requete, reponse) => {
  reponse.json({ ok: true, heure_serveur: new Date().toISOString(), service: "rhconnect-lite" });
});

/** Informations non secrètes nécessaires à la configuration du classeur. */
app.get("/api/config/public", (requete, reponse) => {
  /* Avec un identifiant de classeur, on renvoie le compte de service QUI LUI EST
     attribué ; sans identifiant, on garde la réponse historique (premier compte). */
  const spreadsheetId = String(requete.query.spreadsheet_id || "").trim();
  reponse.json({
    compte_service: spreadsheetId ? compteServicePour(spreadsheetId) : compteServiceParDefaut(),
    colonnes: COLONNES,
    colonnes_synthese: COLONNES_SYNTHESE,
    mode_test: modeTestLocal(),
  });
});

/**
 * Test d'accès en écriture au classeur : la ligne d'essai est supprimée
 * immédiatement après insertion. Chaque installation garde SON classeur.
 */
app.post("/api/sheets/test", antiForceBrute, async (requete, reponse) => {
  const jeton = String(requete.get(EN_TETE_JETON) || "").trim();
  if (!jetonValide(jeton)) {
    reponse.status(400).json({ erreur: "jeton_installation_invalide" });
    return;
  }

  const parametres = parametresClasseurValides(requete.body);
  if (!parametres) {
    reponse.status(400).json({ erreur: "parametres_sheets_invalides" });
    return;
  }

  try {
    const resultat = await testerClasseur(parametres);
    configurerInstallation(jeton, {
      ...parametres,
      /* Sans écriture réelle, on ne peut pas dater une connexion Google. */
      prouverConnexion: !modeTestLocal(),
    });
    reponse.json(resultat);
  } catch (erreur) {
    journaliser("sheets_test_echec", parametres.spreadsheetId, String(erreur.message || erreur));
    reponse.status(502).json({ erreur: "sheet_inaccessible", detail: String(erreur.message || erreur) });
  }
});

/** Connexion légère au proxy Sheets : prouve que cette installation reste active. */
app.get("/api/sheets/connexion", antiForceBrute, (requete, reponse) => {
  const installation = installationDepuisRequete(requete, reponse);
  if (!installation) return;

  const maintenant = new Date().toISOString();
  /* Le mode test n'écrit rien : il ne peut pas prouver une connexion Sheets. */
  if (!modeTestLocal()) marquerConnexionInstallation(installation.jeton_hash);
  journaliser(
    "sheets_connexion",
    installation.spreadsheet_id,
    `installation=${installation.id.slice(0, 8)} · ${installation.sheet_name}`,
  );
  reponse.json({
    ok: true,
    mode: modeTestLocal() ? "test-local" : "google",
    heure_serveur: maintenant,
  });
});

/**
 * Écriture des pointages de cette installation vers SON Google Sheet.
 * Chaque ID n'est écrit qu'une seule fois, et les données d'une autre
 * installation ne sont jamais accessibles.
 */
app.post("/api/pointages", antiForceBrute, async (requete, reponse) => {
  const installation = installationDepuisRequete(requete, reponse);
  if (!installation) return;

  const donnees = requete.body?.pointages;
  if (!Array.isArray(donnees) || !donnees.length || donnees.length > 100) {
    reponse.status(400).json({ erreur: "lot_invalide" });
    return;
  }

  const maintenant = new Date().toISOString();
  const uniques = new Map();

  for (const pointage of donnees) {
    const horodatage = String(pointage?.horodatage || "");
    const horloge = new Date(horodatage).getTime();
    const tropEnAvant = horloge - Date.now() > TOLERANCE_HORLOGE_MS;
    const dateMax = pointage?.date_max_vue ? new Date(pointage.date_max_vue).getTime() : 0;
    const dateMaxEnAvant = dateMax - Date.now() > TOLERANCE_HORLOGE_MS;
    const dateLocale = /^\d{4}-\d{2}-\d{2}$/.test(String(pointage?.date_local || ""))
      ? pointage.date_local
      : horodatage.slice(0, 10);
    const heureLocale = /^\d{2}:\d{2}$/.test(String(pointage?.heure_locale || ""))
      ? pointage.heure_locale
      : horodatage.slice(11, 16);
    const retard = Number(pointage?.retard_minutes);
    if (
      (pointage?.matricule !== undefined &&
        (typeof pointage.matricule !== "string" || pointage.matricule.length > 80)) ||
      (pointage?.employe !== undefined &&
        (typeof pointage.employe !== "string" || pointage.employe.length > 200)) ||
      (pointage?.poste !== undefined &&
        (typeof pointage.poste !== "string" || pointage.poste.length > 120)) ||
      (pointage?.retard_minutes !== undefined &&
        (!Number.isFinite(retard) || retard < 0 || retard > 1440))
    ) {
      reponse.status(400).json({ erreur: "pointage_invalide" });
      return;
    }

    if (
      !pointage ||
      typeof pointage.id !== "string" ||
      !FORMAT_ID.test(pointage.id) ||
      !Number.isFinite(horloge) ||
      tropEnAvant ||
      dateMaxEnAvant ||
      !["arrivee", "pause", "reprise", "depart"].includes(pointage.type) ||
      !["visage", "empreinte", "badge"].includes(pointage.methode) ||
      typeof pointage.identite !== "string" ||
      pointage.identite.length > 300 ||
      typeof pointage.statut !== "string" ||
      !STATUTS_POINTAGE.has(pointage.statut)
    ) {
      reponse.status(400).json({ erreur: "pointage_invalide" });
      return;
    }
    if (!uniques.has(pointage.id)) {
      uniques.set(pointage.id, {
        id: pointage.id,
        horodatage: new Date(horloge).toISOString(),
        type: pointage.type,
        methode: pointage.methode,
        identite: pointage.identite,
        statut: pointage.statut || "present",
        date_local: dateLocale,
        heure_locale: heureLocale,
        matricule: String(pointage.matricule || ""),
        employe: String(pointage.employe || ""),
        poste: String(pointage.poste || ""),
        retard_minutes: Number.isFinite(retard) ? retard : 0,
      });
    }
  }

  const deja = [
    ...idsDejaSynchronises([...uniques.keys()], installation.jeton_hash),
  ];
  const nouveaux = [...uniques.values()].filter(pointage => !deja.includes(pointage.id));
  const aEcrire = nouveaux.filter(pointage => {
    if (pointagesEnCours.has(pointage.id)) return false;
    pointagesEnCours.add(pointage.id);
    return true;
  });
  const enAttente = nouveaux
    .filter(pointage => !aEcrire.includes(pointage))
    .map(pointage => pointage.id);

  /* Refus explicite en mode test : jamais de « synchronisé » sans écriture réelle. */
  if (modeTestLocal()) {
    journaliser(
      "pointages_refuses_test_local",
      installation.spreadsheet_id,
      `${nouveaux.length} ligne(s) non écrite(s) · RHCL_SHEETS_TEST=1`,
    );
    reponse.status(503).json({
      ok: false,
      erreur: "mode_test_local",
      detail:
        "Mode test local actif : aucune ligne n'est écrite dans Google Sheets. " +
        "Installez la clé du compte de service et désactivez RHCL_SHEETS_TEST.",
      en_attente: nouveaux.map(pointage => pointage.id),
      heure_serveur: maintenant,
      mode: "test-local",
    });
    return;
  }

  try {
    let lignesEcrites = [];
    if (aEcrire.length) {
      const lignes = aEcrire.map(pointage => [
        pointage.horodatage,
        sansFormule(pointage.poste || "Poste non renseigné"),
        pointage.type,
        pointage.methode,
        pointage.identite,
        pointage.statut,
        pointage.id,
        maintenant,
      ]);
      const resultat = await ecrireLignes({
        spreadsheetId: installation.spreadsheet_id,
        sheetName: installation.sheet_name,
        lignes,
        ids: aEcrire.map(pointage => pointage.id),
        pointages: aEcrire,
      });
      const numeros = new Map((resultat.lignes || []).map(ligne => [ligne.id, ligne.ligne]));
      enregistrerPointagesRecus(
        aEcrire.map(pointage => ({ ...pointage, sheet_ligne_id: numeros.get(pointage.id) ?? null })),
        installation.jeton_hash,
      );
      lignesEcrites = aEcrire.map(pointage => ({
        id: pointage.id,
        sheet_ligne_id: numeros.get(pointage.id) ?? null,
      }));
      journaliser(
        "pointages_synchronises",
        installation.spreadsheet_id,
        `${lignesEcrites.length} ligne(s) · mode=${resultat.mode} · ${installation.sheet_name}` +
          ` · installation=${installation.id.slice(0, 8)}` +
          ` · synthèse=${resultat.synthese?.ok ? `${resultat.synthese.lignes} ligne(s)` : "échec"}`,
      );
      marquerConnexionInstallation(installation.jeton_hash);
      reponse.json({
        ok: true,
        synchronises: lignesEcrites,
        deja_synchronises: deja,
        en_attente: enAttente,
        heure_serveur: maintenant,
        colonnes: COLONNES,
        colonnes_synthese: COLONNES_SYNTHESE,
        synthese: resultat.synthese || null,
        mode: resultat.mode,
      });
      return;
    }

    marquerConnexionInstallation(installation.jeton_hash);
    reponse.json({
      ok: true,
      synchronises: [],
      deja_synchronises: deja,
      en_attente: enAttente,
      heure_serveur: maintenant,
      colonnes: COLONNES,
      mode: "google",
    });
  } catch (erreur) {
    journaliser("sheets_sync_echec", installation.spreadsheet_id, String(erreur.message || erreur));
    reponse.status(502).json({
      erreur: "synchronisation_impossible",
      detail: String(erreur.message || erreur),
    });
  } finally {
    for (const pointage of aEcrire) pointagesEnCours.delete(pointage.id);
  }
});

/** Export des lignes A:H de l'installation appelante uniquement. */
app.get("/api/client/export", antiForceBrute, (requete, reponse) => {
  const installation = installationDepuisRequete(requete, reponse);
  if (!installation) return;

  const lignes = listerPointagesRecus(installation.jeton_hash).map(ligne => {
    const nettoyee = {};
    for (const colonne of COLONNES) nettoyee[colonne] = sansFormule(ligne[colonne]);
    return nettoyee;
  });
  journaliser("export_serveur", installation.spreadsheet_id, `${lignes.length} ligne(s)`);
  reponse.json({
    ok: true,
    colonnes: COLONNES,
    lignes,
    genere_le: new Date().toISOString(),
  });
});

app.use((erreur, _requete, reponse, _suivant) => {
  console.error("[api]", erreur);
  reponse.status(500).json({ erreur: "erreur_interne" });
});

app.listen(PORT, "127.0.0.1", () => {
  if (modeTestLocal()) {
    console.warn("⚠️  MODE TEST SHEETS ACTIF (RHCL_SHEETS_TEST=1) — jamais en production.");
  }
  console.log(`RHConnect Lite API multi-clients : http://127.0.0.1:${PORT}`);
});
