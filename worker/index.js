/**
 * RHConnect Lite — API Cloudflare Workers (gratuit, sans carte bancaire).
 *
 * Une seule instance sert plusieurs clients : chaque poste envoie un jeton
 * d'installation généré automatiquement dans l'en-tête
 * `X-RHConnect-Installation`. Le serveur ne conserve que son empreinte SHA-256
 * dans D1 et l'associe au classeur Google Sheet choisi lors de la configuration.
 *
 * Le front et la PWA ne changent pas : toutes les routes restent sous /api/…
 * Les fichiers statiques sont servis par Cloudflare, sauf le worker SQLite et
 * ses WASM dont la revalidation conditionnelle est neutralisée (jamais de 304).
 */

import { COLONNES, COLONNES_SYNTHESE, sansFormule } from "../server/sheets-core.js";
import {
  compterTentative,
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
  supprimerPointageRecu,
} from "./db.js";
import {
  compteServiceParDefaut,
  compteServicePour,
  consommerActivation,
  ecrireLignes,
  modeTestLocal,
  testerClasseur,
  traiterValidation,
  verifierActivation,
} from "./sheets.js";
import { ActivationErreur } from "../server/activation-core.js";

const EN_TETE_JETON = "x-rhconnect-installation";
const LIMITE = 20;
const FENETRE_MS = 60_000;
const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;
const FORMAT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Statuts métier autorisés dans la colonne F du Sheet. */
const STATUTS_POINTAGE = new Set(["present", "en_pause", "absent"]);
/** Décisions Admin possibles sur un pointage « à valider ». */
const ACTIONS_VALIDATION = new Set(["valider", "rejeter"]);

/** IDs en cours d'écriture : évite deux écritures concurrentes du même pointage. */
const pointagesEnCours = new Set();

function json(donnees, statut = 200) {
  return new Response(JSON.stringify(donnees), {
    status: statut,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function lireCorps(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * Le jeton d'installation identifie le poste : chaque client a son propre
 * compteur, même si plusieurs postes partagent la même IP publique (NAT).
 */
async function limiteDepassee(request, env) {
  const jeton = String(request.headers.get(EN_TETE_JETON) || "").trim();
  const cle = jetonValide(jeton)
    ? `jeton:${await hashJeton(jeton)}`
    : `ip:${request.headers.get("cf-connecting-ip") || "inconnu"}`;
  const { compte } = await compterTentative(env, cle, LIMITE, FENETRE_MS);
  return compte > LIMITE;
}

/**
 * Résout l'installation appelante. Le jeton n'est jamais un code saisi : il est
 * généré par le poste et transmis en en-tête HTTPS.
 */
async function installationDepuisRequete(request, env) {
  const jeton = String(request.headers.get(EN_TETE_JETON) || "").trim();
  if (!jetonValide(jeton)) {
    return {
      reponse: json(
        {
          erreur: "jeton_installation_invalide",
          detail: "Ce poste doit être configuré via /configurer avant de synchroniser.",
        },
        400,
      ),
    };
  }
  const installation =
    (await lireInstallationParJeton(env, jeton)) ||
    (await revendiquerConfigurationLegacee(env, jeton));
  if (!installation) {
    return {
      reponse: json(
        {
          erreur: "installation_non_configuree",
          detail: "Renseignez le lien du Google Sheet dans /configurer.",
        },
        403,
      ),
    };
  }
  return { installation };
}

function parametresClasseurValides(body) {
  const spreadsheetId = String(body?.spreadsheet_id || "").trim();
  const sheetName = String(body?.sheet_name || "").trim();
  const typeAppareil = String(body?.type_appareil || "").trim();
  return /^[A-Za-z0-9_-]{10,150}$/.test(spreadsheetId) &&
    sheetName.length > 0 &&
    sheetName.length <= 100 &&
    ["mobile", "pc", "pc-empreinte"].includes(typeAppareil)
    ? { spreadsheetId, sheetName, typeAppareil }
    : null;
}

async function routeSante() {
  return json({
    ok: true,
    heure_serveur: new Date().toISOString(),
    service: "rhconnect-lite",
    hebergement: "cloudflare-workers",
  });
}

/** Informations non secrètes nécessaires à la configuration du classeur. */
async function routeConfigPublic(url, env) {
  /* Avec un identifiant de classeur, on renvoie le compte de service QUI LUI EST
     attribué ; sans identifiant, on garde la réponse historique (premier compte). */
  const spreadsheetId = String(url.searchParams.get("spreadsheet_id") || "").trim();
  return json({
    compte_service: spreadsheetId
      ? await compteServicePour(env, spreadsheetId)
      : await compteServiceParDefaut(env),
    colonnes: COLONNES,
    colonnes_synthese: COLONNES_SYNTHESE,
    mode_test: modeTestLocal(env),
  });
}

/**
 * Test d'accès en écriture au classeur : la ligne d'essai est supprimée
 * immédiatement après insertion. Chaque installation garde SON classeur.
 */
async function routeTestSheets(request, env) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const jeton = String(request.headers.get(EN_TETE_JETON) || "").trim();
  if (!jetonValide(jeton)) return json({ erreur: "jeton_installation_invalide" }, 400);

  const corps = await lireCorps(request);
  const parametres = parametresClasseurValides(corps);
  if (!parametres) return json({ erreur: "parametres_sheets_invalides" }, 400);

  try {
    const resultat = await testerClasseur(env, parametres);
    if (corps?.enregistrer !== false) {
      await configurerInstallation(env, jeton, {
        ...parametres,
        /* Sans écriture réelle, on ne peut pas dater une connexion Google. */
        prouverConnexion: !modeTestLocal(env),
      });
    }
    return json(resultat);
  } catch (erreur) {
    await journaliser(
      env,
      "sheets_test_echec",
      parametres.spreadsheetId,
      String(erreur.message || erreur),
    );
    return json({ erreur: "sheet_inaccessible", detail: String(erreur.message || erreur) }, 502);
  }
}

/** Connexion légère au proxy Sheets : prouve que cette installation reste active. */
async function routeConnexionSheets(request, env) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const resolution = await installationDepuisRequete(request, env);
  if (resolution.reponse) return resolution.reponse;
  const installation = resolution.installation;

  const maintenant = new Date().toISOString();
  /* Le mode test n'écrit rien : il ne peut pas prouver une connexion Sheets. */
  if (!modeTestLocal(env)) await marquerConnexionInstallation(env, installation.jeton_hash);
  await journaliser(
    env,
    "sheets_connexion",
    installation.spreadsheet_id,
    `installation=${installation.id.slice(0, 8)} · ${installation.sheet_name}`,
  );
  return json({
    ok: true,
    mode: modeTestLocal(env) ? "test-local" : "google",
    heure_serveur: maintenant,
  });
}

/**
 * Écriture des pointages de cette installation vers SON Google Sheet.
 * Chaque ID n'est écrit qu'une seule fois, et les données d'une autre
 * installation ne sont jamais accessibles.
 */
async function routePointages(request, env) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const resolution = await installationDepuisRequete(request, env);
  if (resolution.reponse) return resolution.reponse;
  const installation = resolution.installation;

  const donnees = (await lireCorps(request))?.pointages;
  if (!Array.isArray(donnees) || !donnees.length || donnees.length > 100) {
    return json({ erreur: "lot_invalide" }, 400);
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
    const posteMode = pointage?.poste_mode === "flexible" ? "flexible" : "standard";
    const retard = Number(pointage?.retard_minutes);
    if (
      (pointage?.matricule !== undefined &&
        (typeof pointage.matricule !== "string" || pointage.matricule.length > 80)) ||
      (pointage?.employe !== undefined &&
        (typeof pointage.employe !== "string" || pointage.employe.length > 200)) ||
      (pointage?.poste !== undefined &&
        (typeof pointage.poste !== "string" || pointage.poste.length > 120)) ||
      (pointage?.site !== undefined &&
        (typeof pointage.site !== "string" || pointage.site.length > 120)) ||
      (pointage?.retard_minutes !== undefined &&
        posteMode !== "flexible" &&
        (!Number.isFinite(retard) || retard < 0 || retard > 1440))
    ) {
      return json({ erreur: "pointage_invalide" }, 400);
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
      return json({ erreur: "pointage_invalide" }, 400);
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
        site: String(pointage.site || "").slice(0, 120),
        poste_mode: posteMode,
        retard_minutes: posteMode === "flexible" ? 0 : Number.isFinite(retard) ? retard : 0,
        statut_validation: ["a_valider", "valide", "rejete"].includes(
          String(pointage.statut_validation || ""),
        )
          ? pointage.statut_validation
          : "aucun",
      });
    }
  }

  const deja = await idsDejaSynchronises(env, [...uniques.keys()], installation.jeton_hash);
  const nouveaux = [...uniques.values()].filter(pointage => !deja.has(pointage.id));
  const aEcrire = nouveaux.filter(pointage => {
    if (pointagesEnCours.has(pointage.id)) return false;
    pointagesEnCours.add(pointage.id);
    return true;
  });
  const enAttente = nouveaux
    .filter(pointage => !aEcrire.includes(pointage))
    .map(pointage => pointage.id);

  /* Refus explicite en mode test : jamais de « synchronisé » sans écriture réelle. */
  if (modeTestLocal(env)) {
    await journaliser(
      env,
      "pointages_refuses_test_local",
      installation.spreadsheet_id,
      `${nouveaux.length} ligne(s) non écrite(s) · RHCL_SHEETS_TEST=1`,
    );
    for (const pointage of aEcrire) pointagesEnCours.delete(pointage.id);
    return json(
      {
        ok: false,
        erreur: "mode_test_local",
        detail:
          "Mode test local actif : aucune ligne n'est écrite dans Google Sheets. " +
          "Importez les clés des comptes de service et désactivez RHCL_SHEETS_TEST.",
        en_attente: nouveaux.map(pointage => pointage.id),
        heure_serveur: maintenant,
        mode: "test-local",
      },
      503,
    );
  }

  try {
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
        sansFormule(pointage.site || ""),
        pointage.poste_mode === "flexible" ? "flexible" : "standard",
        pointage.statut_validation === "a_valider" ? "a_valider" : "",
        String(pointage.date_local || ""),
        String(pointage.heure_locale || ""),
      ]);
      const resultat = await ecrireLignes(env, {
        spreadsheetId: installation.spreadsheet_id,
        sheetName: installation.sheet_name,
        lignes,
        ids: aEcrire.map(pointage => pointage.id),
        pointages: aEcrire,
        idsAValider: aEcrire
          .filter(pointage => pointage.statut_validation === "a_valider")
          .map(pointage => pointage.id),
      });
      const numeros = new Map((resultat.lignes || []).map(ligne => [ligne.id, ligne.ligne]));
      await enregistrerPointagesRecus(
        env,
        aEcrire.map(pointage => ({
          ...pointage,
          sheet_ligne_id: numeros.get(pointage.id) ?? null,
        })),
        installation.jeton_hash,
      );
      const lignesEcrites = aEcrire.map(pointage => ({
        id: pointage.id,
        sheet_ligne_id: numeros.get(pointage.id) ?? null,
      }));
      await journaliser(
        env,
        "pointages_synchronises",
        installation.spreadsheet_id,
        `${lignesEcrites.length} ligne(s) · mode=${resultat.mode} · ${installation.sheet_name}` +
          ` · installation=${installation.id.slice(0, 8)}` +
          ` · synthèse=${resultat.synthese?.ok ? `${resultat.synthese.lignes} ligne(s)` : "échec"}`,
      );
      await marquerConnexionInstallation(env, installation.jeton_hash);
      return json({
        ok: true,
        synchronises: lignesEcrites,
        deja_synchronises: [...deja],
        en_attente: enAttente,
        heure_serveur: maintenant,
        colonnes: COLONNES,
        colonnes_synthese: COLONNES_SYNTHESE,
        synthese: resultat.synthese || null,
        mode: resultat.mode,
      });
    }

    await marquerConnexionInstallation(env, installation.jeton_hash);
    return json({
      ok: true,
      synchronises: [],
      deja_synchronises: [...deja],
      en_attente: enAttente,
      heure_serveur: maintenant,
      colonnes: COLONNES,
      mode: "google",
    });
  } catch (erreur) {
    await journaliser(
      env,
      "sheets_sync_echec",
      installation.spreadsheet_id,
      String(erreur.message || erreur),
    );
    return json(
      { erreur: "synchronisation_impossible", detail: String(erreur.message || erreur) },
      502,
    );
  } finally {
    for (const pointage of aEcrire) pointagesEnCours.delete(pointage.id);
  }
}

/**
 * Décision Admin sur un pointage badge déjà synchronisé.
 * `valider` normalise la ligne et alimente la Synthèse ; `rejeter` supprime la
 * ligne Sheet et le pointage côté serveur. Seule l'installation propriétaire
 * du pointage peut agir.
 */
async function routeValidationPointage(request, env) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const resolution = await installationDepuisRequete(request, env);
  if (resolution.reponse) return resolution.reponse;
  const installation = resolution.installation;

  const body = await lireCorps(request);
  const action = String(body?.action || "");
  const pointage = body?.pointage;
  if (!ACTIONS_VALIDATION.has(action)) {
    return json({ erreur: "action_invalide", detail: "Action attendue : valider ou rejeter." }, 400);
  }
  if (
    !pointage ||
    typeof pointage.id !== "string" ||
    !FORMAT_ID.test(pointage.id) ||
    typeof pointage.type !== "string" ||
    !["arrivee", "pause", "reprise", "depart"].includes(pointage.type)
  ) {
    return json({ erreur: "pointage_invalide" }, 400);
  }

  /* La validation n'est possible qu'après une écriture réelle dans le classeur. */
  const deja = await idsDejaSynchronises(env, [pointage.id], installation.jeton_hash);
  if (!deja.has(pointage.id)) {
    return json(
      {
        erreur: "pointage_non_synchronise",
        detail:
          "Ce pointage n'est pas encore écrit dans le classeur : attendez la synchronisation avant de le valider.",
      },
      409,
    );
  }

  const horodatage = String(pointage.horodatage || "");
  const dateLocale = /^\d{4}-\d{2}-\d{2}$/.test(String(pointage.date_local || ""))
    ? pointage.date_local
    : horodatage.slice(0, 10);
  const heureLocale = /^\d{2}:\d{2}$/.test(String(pointage.heure_locale || ""))
    ? pointage.heure_locale
    : horodatage.slice(11, 16);
  const retard = Number(pointage.retard_minutes);
  const posteMode = pointage.poste_mode === "flexible" ? "flexible" : "standard";
  const propre = {
    id: pointage.id,
    horodatage,
    type: pointage.type,
    methode: ["visage", "empreinte", "badge"].includes(pointage.methode)
      ? pointage.methode
      : "badge",
    identite: String(pointage.identite || "").slice(0, 300),
    statut: STATUTS_POINTAGE.has(pointage.statut) ? pointage.statut : "",
    date_local: dateLocale,
    heure_locale: heureLocale,
    matricule: String(pointage.matricule || "").slice(0, 80),
    employe: String(pointage.employe || "").slice(0, 200),
    poste: String(pointage.poste || "").slice(0, 120),
    site: String(pointage.site || "").slice(0, 120),
    poste_mode: posteMode,
    retard_minutes:
      posteMode === "flexible"
        ? 0
        : Number.isFinite(retard) && retard >= 0 && retard <= 1440
          ? retard
          : 0,
  };

  try {
    const resultat = await traiterValidation(env, {
      spreadsheetId: installation.spreadsheet_id,
      sheetName: installation.sheet_name,
      id: pointage.id,
      action,
      pointage: propre,
    });
    if (action === "rejeter") {
      await supprimerPointageRecu(env, pointage.id, installation.jeton_hash);
    }
    await journaliser(
      env,
      action === "valider" ? "pointage_valide_api" : "pointage_rejete_api",
      pointage.id,
      `${installation.sheet_name} · ligne=${resultat.ligne || "introuvable"}`,
    );
    return json({
      ok: true,
      mode: resultat.mode,
      ligne: resultat.ligne,
      synthese: resultat.synthese || null,
    });
  } catch (erreur) {
    if (modeTestLocal(env)) {
      return json(
        { erreur: "validation_refusee_test_local", detail: String(erreur.message || erreur) },
        503,
      );
    }
    await journaliser(
      env,
      "validation_pointage_echec",
      pointage.id,
      String(erreur.message || erreur),
    );
    return json(
      { erreur: "validation_impossible", detail: String(erreur.message || erreur) },
      502,
    );
  }
}

/** Export des lignes A:I de l'installation appelante uniquement. */
async function routeExport(request, env) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const resolution = await installationDepuisRequete(request, env);
  if (resolution.reponse) return resolution.reponse;
  const installation = resolution.installation;

  const lignes = (await listerPointagesRecus(env, installation.jeton_hash)).map(ligne => {
    const nettoyee = {};
    for (const colonne of COLONNES) nettoyee[colonne] = sansFormule(ligne[colonne]);
    return nettoyee;
  });
  await journaliser(env, "export_serveur", installation.spreadsheet_id, `${lignes.length} ligne(s)`);
  return json({
    ok: true,
    colonnes: COLONNES,
    lignes,
    genere_le: new Date().toISOString(),
  });
}

/* ------------------------------------------------------------------ */
/* Codes d'activation                                                  */
/* ------------------------------------------------------------------ */

function repondreErreurActivation(erreur) {
  if (erreur instanceof ActivationErreur) {
    return json({ erreur: erreur.code, detail: erreur.message }, erreur.status);
  }
  console.error("[activation]", erreur);
  return json(
    {
      erreur: "activation_indisponible",
      detail: "Vérification du code d'activation momentanément impossible. Réessayez.",
    },
    502,
  );
}

/** Vérifie ou consomme un code d'activation pour l'installation appelante. */
async function routeActivation(request, env, action) {
  if (await limiteDepassee(request, env)) {
    return json({ erreur: "trop_de_tentatives", retry_after: 60 }, 429);
  }
  const jeton = String(request.headers.get(EN_TETE_JETON) || "").trim();
  if (!jetonValide(jeton)) return json({ erreur: "jeton_installation_invalide" }, 400);

  /* Identifiant court et stable du poste, dérivé du jeton d'installation. */
  const installation = (await hashJeton(jeton)).slice(0, 16);
  const code = (await lireCorps(request))?.code;

  try {
    const activation =
      action === "consommer"
        ? await consommerActivation(env, { code, installation })
        : await verifierActivation(env, { code, installation });
    return json({ ok: true, activation });
  } catch (erreur) {
    return repondreErreurActivation(erreur);
  }
}

async function routerApi(request, env, url) {
  if (request.method === "GET" && url.pathname === "/api/sante") return routeSante();
  if (request.method === "GET" && url.pathname === "/api/config/public") {
    return routeConfigPublic(url, env);
  }
  if (request.method === "POST" && url.pathname === "/api/sheets/test") {
    return routeTestSheets(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/sheets/connexion") {
    return routeConnexionSheets(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/pointages") {
    return routePointages(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/pointages/valider") {
    return routeValidationPointage(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/client/export") {
    return routeExport(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/activation/verifier") {
    return routeActivation(request, env, "verifier");
  }
  if (request.method === "POST" && url.pathname === "/api/activation/consommer") {
    return routeActivation(request, env, "consommer");
  }
  return json({ erreur: "route_inconnue" }, 404);
}

/**
 * Sert le worker SQLite et ses WASM sans revalidation conditionnelle.
 * Chrome refuse un 304 sans corps pour un script module de Worker.
 */
async function servirSansRevalidation(request, env) {
  const entetes = new Headers(request.headers);
  entetes.delete("if-none-match");
  entetes.delete("if-modified-since");

  let demande = new Request(request.url, {
    method: request.method,
    headers: entetes,
    redirect: request.redirect,
  });
  let reponse = await env.ASSETS.fetch(demande);

  if (reponse.status === 304) {
    const url = new URL(request.url);
    url.searchParams.set("rhcl", String(Date.now()));
    demande = new Request(url.toString(), {
      method: request.method,
      headers: entetes,
      redirect: request.redirect,
    });
    reponse = await env.ASSETS.fetch(demande);
  }

  const sortie = new Headers(reponse.headers);
  sortie.set("Cache-Control", "no-store, no-cache, must-revalidate");
  sortie.set("Pragma", "no-cache");
  sortie.delete("ETag");
  sortie.delete("Last-Modified");
  sortie.set("Cross-Origin-Opener-Policy", "same-origin");
  sortie.set("Cross-Origin-Embedder-Policy", "require-corp");

  return new Response(reponse.body, {
    status: reponse.status === 304 ? 200 : reponse.status,
    headers: sortie,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        return await routerApi(request, env, url);
      } catch (erreur) {
        console.error("[api]", erreur);
        return json({ erreur: "erreur_interne" }, 500);
      }
    }
    if (url.pathname.startsWith("/workers/") || url.pathname.startsWith("/vendor/sqlite/")) {
      return servirSansRevalidation(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
