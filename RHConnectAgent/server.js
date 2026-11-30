"use strict";

/**
 * Agent loopback RHConnect Lite : écoute uniquement sur 127.0.0.1, exige un
 * jeton et refuse toute requête dont l'Origin n'est pas explicitement autorisée.
 * Aucune donnée biométrique n'est écrite sur le disque par cet agent.
 */

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { creerLecteur } = require("./sdk");

const PORT = Number(process.env.RHCL_AGENT_PORT || 37841);
const HOTE = "127.0.0.1";
const CHEMIN_JETON = path.join(__dirname, "agent-token.txt");
const TAILLE_MAX = 256 * 1024;
const SEUIL_SIMILARITE = 0.82;

function lireOuCreerJeton() {
  if (fs.existsSync(CHEMIN_JETON)) {
    const jeton = fs.readFileSync(CHEMIN_JETON, "utf8").trim();
    if (jeton) return jeton;
  }
  const jeton = crypto.randomBytes(32).toString("base64url");
  fs.writeFileSync(CHEMIN_JETON, `${jeton}\n`, { mode: 0o600 });
  return jeton;
}

const JETON = lireOuCreerJeton();
const ORIGINES_AUTORISEES = new Set(
  [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    ...(process.env.RHCL_ORIGINS || "").split(",").map(partie => partie.trim()).filter(Boolean),
  ],
);

function origineAutorisee(requete) {
  const origine = requete.headers.origin;
  return Boolean(origine && ORIGINES_AUTORISEES.has(origine));
}

function appliquerCors(requete, reponse) {
  const origine = requete.headers.origin;
  if (origine && ORIGINES_AUTORISEES.has(origine)) {
    reponse.setHeader("Access-Control-Allow-Origin", origine);
    reponse.setHeader("Access-Control-Allow-Headers", "Content-Type, X-RHCL-Token");
    reponse.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    reponse.setHeader("Vary", "Origin");
  }
}

function repondre(requete, reponse, statut, donnees) {
  appliquerCors(requete, reponse);
  reponse.writeHead(statut, { "Content-Type": "application/json; charset=utf-8" });
  reponse.end(JSON.stringify(donnees));
}

function jetonValide(requete) {
  const recu = String(requete.headers["x-rhcl-token"] || "");
  const attendu = Buffer.from(JETON);
  const recuBuffer = Buffer.from(recu);
  return recuBuffer.length === attendu.length && crypto.timingSafeEqual(recuBuffer, attendu);
}

function lireCorps(requete) {
  return new Promise((resolve, reject) => {
    let brut = "";
    requete.on("data", morceau => {
      brut += morceau;
      if (brut.length > TAILLE_MAX) {
        reject(new Error("Requête trop volumineuse."));
        requete.destroy();
      }
    });
    requete.on("end", () => {
      try {
        resolve(brut ? JSON.parse(brut) : {});
      } catch {
        reject(new Error("Corps JSON invalide."));
      }
    });
    requete.on("error", reject);
  });
}

function proteger(requete, reponse) {
  if (!origineAutorisee(requete)) {
    repondre(requete, reponse, 403, { ok: false, erreur: "Origin non autorisée." });
    return false;
  }
  if (!jetonValide(requete)) {
    repondre(requete, reponse, 401, { ok: false, erreur: "Jeton agent invalide." });
    return false;
  }
  return true;
}

async function demarrer() {
  const { lecteur, mode } = await creerLecteur();

  const serveur = http.createServer(async (requete, reponse) => {
    const cheminUrl = new URL(requete.url || "/", `http://${HOTE}:${PORT}`).pathname;

    if (requete.method === "OPTIONS") {
      if (!origineAutorisee(requete)) {
        reponse.writeHead(403);
        reponse.end();
        return;
      }
      appliquerCors(requete, reponse);
      reponse.writeHead(204);
      reponse.end();
      return;
    }

    if (cheminUrl === "/health" && requete.method === "GET") {
      repondre(requete, reponse, 200, { ok: true, lecteur_id: lecteur.id, mode });
      return;
    }

    if (requete.method !== "POST" || !["/enroll", "/verify", "/identifier"].includes(cheminUrl)) {
      repondre(requete, reponse, 404, { ok: false, erreur: "Endpoint inconnu." });
      return;
    }
    if (!proteger(requete, reponse)) return;
    if (!String(requete.headers["content-type"] || "").includes("application/json")) {
      repondre(requete, reponse, 415, { ok: false, erreur: "Content-Type JSON requis." });
      return;
    }

    try {
      const corps = await lireCorps(requete);
      if (cheminUrl === "/enroll") {
        const poses = Number(corps.poses);
        if (!Number.isInteger(poses) || poses < 3 || poses > 5) {
          repondre(requete, reponse, 400, { ok: false, erreur: "Trois poses minimum." });
          return;
        }
        const templates = [];
        for (let indexe = 0; indexe < poses; indexe += 1) {
          templates.push(await lecteur.capturer());
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        const similarites = [];
        for (let indexe = 1; indexe < templates.length; indexe += 1) {
          similarites.push(await lecteur.comparer(templates[0], templates[indexe]));
        }
        if (similarites.some(valeur => valeur < SEUIL_SIMILARITE)) {
          repondre(requete, reponse, 422, { ok: false, erreur: "Les poses ne proviennent pas du même doigt." });
          return;
        }
        console.error("[RHCL] enrôlement accepté (templates non persistés par l'agent)");
        repondre(requete, reponse, 200, { ok: true, lecteur_id: lecteur.id, templates });
        return;
      }

      if (cheminUrl === "/identifier") {
        const candidats = corps.candidats;
        const valide = Array.isArray(candidats) && candidats.length > 0 && candidats.length <= 50 &&
          candidats.every(candidat => typeof candidat.id === "string" && candidat.id &&
            Array.isArray(candidat.templates) && candidat.templates.length > 0 &&
            candidat.templates.length <= 5 &&
            candidat.templates.every(template => typeof template === "string" && template.length <= 8192));
        if (!valide) {
          repondre(requete, reponse, 400, { ok: false, erreur: "Candidats invalides." });
          return;
        }
        const nouvelle = await lecteur.capturer();
        let meilleurId = null;
        let meilleurScore = -1;
        for (const candidat of candidats) {
          const scores = await Promise.all(candidat.templates.map(template => lecteur.comparer(template, nouvelle)));
          const score = Math.max(...scores);
          if (score > meilleurScore) {
            meilleurScore = score;
            meilleurId = candidat.id;
          }
        }
        const reconnu = meilleurScore >= SEUIL_SIMILARITE;
        console.error(`[RHCL] identification ${reconnu ? "acceptée" : "refusée"} (score=${meilleurScore.toFixed(3)})`);
        repondre(requete, reponse, 200, {
          ok: reconnu,
          utilisateur_id: reconnu ? meilleurId : null,
          score: meilleurScore,
          erreur: reconnu ? undefined : "Aucune empreinte enregistrée ne correspond.",
        });
        return;
      }

      const templates = corps.templates;
      if (!Array.isArray(templates) || templates.length === 0 || templates.length > 5 ||
          templates.some(template => typeof template !== "string" || template.length > 8192)) {
        repondre(requete, reponse, 400, { ok: false, erreur: "Templates invalides." });
        return;
      }
      const nouvelle = await lecteur.capturer();
      const scores = await Promise.all(templates.map(template => lecteur.comparer(template, nouvelle)));
      const score = Math.max(...scores);
      const ok = score >= SEUIL_SIMILARITE;
      console.error(`[RHCL] vérification ${ok ? "acceptée" : "refusée"} (score=${score.toFixed(3)})`);
      repondre(requete, reponse, ok ? 200 : 401, { ok, score });
    } catch (erreur) {
      repondre(requete, reponse, 500, { ok: false, erreur: String(erreur && erreur.message || erreur) });
    }
  });

  serveur.listen(PORT, HOTE, () => {
    console.log(`[RHCL] Agent démarré sur http://${HOTE}:${PORT}`);
    console.log(`[RHCL] Mode lecteur : ${mode} — identifiant : ${lecteur.id}`);
    console.log(`[RHCL] Jeton (à saisir dans RHConnect Lite > Paramètres) : ${JETON}`);
    console.log(`[RHCL] Origines autorisées : ${[...ORIGINES_AUTORISEES].join(", ")}`);
    if (mode === "simulation") {
      console.warn("[RHCL] ATTENTION : simulation active. Interdite en production.");
    }
  });
}

demarrer().catch(erreur => {
  console.error("[RHCL] Démarrage impossible :", erreur.message);
  process.exitCode = 1;
});
