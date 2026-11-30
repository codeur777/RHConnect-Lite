/**
 * RHConnect Lite — API interne (registre de licence + proxy Google Sheets).
 * Le serveur écoute sur 127.0.0.1:8787 en développement ; en production il est
 * derrière le même domaine HTTPS que la PWA (proxy /api).
 */

import express from "express";
import { chargerCles, clePubliquePem, signerLicence } from "./licence.js";
import {
  clientActif,
  clientPeutSynchroniser,
  configurerClient,
  enregistrerPointagesRecus,
  idsDejaSynchronises,
  journaliser,
  listerPointagesRecus,
  marquerConnexionServeur,
  trouverClient,
} from "./store.js";
import {
  COLONNES,
  COLONNES_SYNTHESE,
  compteService,
  ecrireLignes,
  modeTestLocal,
  sansFormule,
  testerClasseur,
} from "./sheets.js";

const PORT = Number(process.env.PORT || 8787);
const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use("/api", (_requete, reponse, suivant) => {
  reponse.set("Cache-Control", "no-store");
  reponse.set("X-Content-Type-Options", "nosniff");
  suivant();
});

chargerCles();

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
  const cle = requete.ip || "inconnu";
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

app.get("/api/sante", (_requete, reponse) => {
  reponse.json({ ok: true, heure_serveur: new Date().toISOString(), service: "rhconnect-lite" });
});

/** Clé publique de vérification (information publique, sans secret). */
app.get("/api/licence/cle-publique", (_requete, reponse) => {
  reponse.type("application/x-pem-file").send(clePubliquePem());
});

/**
 * Validation d'un code client. Le registre est en lecture seule : cette API ne
 * crée ni ne modifie aucun code.
 */
app.get("/api/licence", antiForceBrute, (requete, reponse) => {
  const code = String(requete.query.code || "").trim().toUpperCase();

  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(code)) {
    reponse.status(400).json({ erreur: "code_invalide" });
    return;
  }

  const client = trouverClient(code);
  if (!client) {
    journaliser("licence_refusee", code, "code_inconnu");
    reponse.status(404).json({ erreur: "code_inconnu" });
    return;
  }

  const expire = new Date(client.expire_le).getTime();
  const statut = Number.isFinite(expire) && expire <= Date.now() ? "expire" : client.statut;

  if (statut !== "actif") {
    journaliser("licence_refusee", code, statut);
    reponse.status(403).json({ erreur: statut });
    return;
  }

  journaliser("licence_delivree", code);
  reponse.json({ ...signerLicence({ ...client, statut }), format: "ed25519-v1" });
});

/** Informations non secrètes nécessaires à la configuration du classeur. */
app.get("/api/config/public", (_requete, reponse) => {
  reponse.json({
    compte_service: compteService(),
    colonnes: COLONNES,
    colonnes_synthese: COLONNES_SYNTHESE,
    mode_test: modeTestLocal(),
  });
});

/**
 * Préconfiguration du classeur pour un code importé depuis Excel/CSV.
 * Aucune écriture : l'assistant peut préremplir les champs sans que l'opérateur
 * retape le lien ni le nom de la feuille. Le test d'écriture reste obligatoire.
 */
app.get("/api/config/client", antiForceBrute, (requete, reponse) => {
  const code = String(requete.query.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(code)) {
    reponse.status(400).json({ erreur: "code_invalide" });
    return;
  }
  const client = clientActif(code);
  if (!client) {
    reponse.status(404).json({ erreur: "code_inconnu" });
    return;
  }
  reponse.json({
    configure: Boolean(client.spreadsheet_id && client.sheet_name),
    spreadsheet_id: client.spreadsheet_id || "",
    sheet_name: client.sheet_name || "",
    type_appareil: client.type_appareil || "pc",
  });
});

/**
 * Test d'accès en écriture au classeur du client : la ligne d'essai est
 * supprimée immédiatement après insertion.
 */
app.post("/api/sheets/test", antiForceBrute, async (requete, reponse) => {
  const {
    code,
    spreadsheet_id: spreadsheetId,
    sheet_name: sheetName,
    type_appareil: typeAppareil,
  } = requete.body || {};
  const codeClient = String(code || "").trim().toUpperCase();
  const client = trouverClient(codeClient);

  if (
    !client ||
    client.statut !== "actif" ||
    new Date(client.expire_le).getTime() <= Date.now()
  ) {
    reponse.status(403).json({ erreur: "licence_invalide" });
    return;
  }

  if (
    typeof spreadsheetId !== "string" ||
    !/^[A-Za-z0-9_-]{10,150}$/.test(spreadsheetId.trim()) ||
    typeof sheetName !== "string" ||
    !sheetName.trim() ||
    sheetName.trim().length > 100 ||
    !["mobile", "pc", "pc-empreinte"].includes(typeAppareil)
  ) {
    reponse.status(400).json({ erreur: "parametres_sheets_invalides" });
    return;
  }

  try {
    const resultat = await testerClasseur({
      code: codeClient,
      spreadsheetId: spreadsheetId.trim(),
      sheetName: sheetName.trim(),
    });
    configurerClient(codeClient, spreadsheetId.trim(), sheetName.trim(), typeAppareil, !modeTestLocal());
    reponse.json(resultat);
  } catch (erreur) {
    journaliser("sheets_test_echec", String(spreadsheetId), String(erreur.message || erreur));
    reponse.status(502).json({ erreur: "sheet_inaccessible", detail: String(erreur.message || erreur) });
  }
});

/** Connexion légère au proxy Sheets : prouve que le poste reste actif. */
app.get("/api/sheets/connexion", antiForceBrute, (requete, reponse) => {
  const codeClient = String(requete.query.code || "").trim().toUpperCase();
  const client = clientActif(codeClient);
  if (!client || !client.spreadsheet_id || !client.sheet_name) {
    reponse.status(403).json({ erreur: "licence_invalide" });
    return;
  }
  if (!clientPeutSynchroniser(client)) {
    reponse.status(403).json({ erreur: "sheets_obsolete" });
    return;
  }
  const mode = modeTestLocal() ? "test-local" : "google";
  const maintenant = new Date().toISOString();
  /* Le mode test n'écrit rien : il ne peut pas prouver une connexion Sheets. */
  if (mode === "google") marquerConnexionServeur(codeClient);
  journaliser("sheets_connexion", codeClient, `ping · ${client.sheet_name} · ${mode}`);
  reponse.json({ ok: true, mode, heure_serveur: maintenant, code_client: codeClient });
});

/**
 * Écriture des pointages en file vers le Google Sheet du client.
 * Le classeur est lu dans le registre serveur : le navigateur ne choisit pas
 * sa cible. Chaque ID n'est écrit qu'une seule fois.
 */
app.post("/api/pointages", antiForceBrute, async (requete, reponse) => {
  const codeClient = String(requete.body?.code || "").trim().toUpperCase();
  const client = clientActif(codeClient);

  if (!client) {
    reponse.status(403).json({ erreur: "licence_invalide" });
    return;
  }
  if (!client.spreadsheet_id || !client.sheet_name) {
    reponse.status(403).json({ erreur: "classeur_non_configure" });
    return;
  }
  if (!clientPeutSynchroniser(client)) {
    reponse.status(403).json({ erreur: "sheets_obsolete" });
    return;
  }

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
      !["visage", "empreinte"].includes(pointage.methode) ||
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

  const deja = [...idsDejaSynchronises([...uniques.keys()])];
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
      codeClient,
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
        codeClient,
        pointage.type,
        pointage.methode,
        pointage.identite,
        pointage.statut,
        pointage.id,
        maintenant,
      ]);
      const resultat = await ecrireLignes({
        spreadsheetId: client.spreadsheet_id,
        sheetName: client.sheet_name,
        lignes,
        ids: aEcrire.map(pointage => pointage.id),
        pointages: aEcrire,
      });
      const numeros = new Map((resultat.lignes || []).map(ligne => [ligne.id, ligne.ligne]));
      enregistrerPointagesRecus(
        codeClient,
        aEcrire.map(pointage => ({ ...pointage, sheet_ligne_id: numeros.get(pointage.id) ?? null })),
      );
      lignesEcrites = aEcrire.map(pointage => ({
        id: pointage.id,
        sheet_ligne_id: numeros.get(pointage.id) ?? null,
      }));
      journaliser(
        "pointages_synchronises",
        codeClient,
        `${lignesEcrites.length} ligne(s) · mode=${resultat.mode} · ${client.sheet_name}` +
          ` · synthèse=${resultat.synthese?.ok ? `${resultat.synthese.lignes} ligne(s)` : "échec"}`,
      );
      marquerConnexionServeur(codeClient);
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

    marquerConnexionServeur(codeClient);
    reponse.json({
      ok: true,
      synchronises: [],
      deja_synchronises: deja,
      en_attente: enAttente,
      heure_serveur: maintenant,
      colonnes: COLONNES,
      mode: modeTestLocal() ? "test-local" : "google",
    });
  } catch (erreur) {
    journaliser("sheets_sync_echec", codeClient, String(erreur.message || erreur));
    reponse.status(502).json({
      erreur: "synchronisation_impossible",
      detail: String(erreur.message || erreur),
    });
  } finally {
    for (const pointage of aEcrire) pointagesEnCours.delete(pointage.id);
  }
});

/** Export serveur des données déjà synchronisées (lignes A:H du classeur). */
app.get("/api/client/export", antiForceBrute, (requete, reponse) => {
  const codeClient = String(requete.query.code || "").trim().toUpperCase();
  const client = clientActif(codeClient);
  if (!client) {
    reponse.status(403).json({ erreur: "licence_invalide" });
    return;
  }

  const lignes = listerPointagesRecus(codeClient).map(ligne => {
    const nettoyee = {};
    for (const colonne of COLONNES) nettoyee[colonne] = sansFormule(ligne[colonne]);
    return nettoyee;
  });
  journaliser("export_serveur", codeClient, `${lignes.length} ligne(s)`);
  reponse.json({
    ok: true,
    code_client: codeClient,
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
  console.log(`RHConnect Lite API : http://127.0.0.1:${PORT}`);
});
