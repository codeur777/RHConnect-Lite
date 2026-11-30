"use strict";

/**
 * Adaptateur lecteur d'empreinte.
 *
 * Aucun SDK fabricant n'est redistribué ici : renseignez `RHCL_FINGERPRINT_SDK`
 * avec le chemin d'un module local exposant `creerLecteur()`. Ce module doit
 * retourner un objet avec :
 *   - `id` : identifiant stable du lecteur (chaque changement force le ré-enrôlement) ;
 *   - `capturer()` : Promise<string> retournant un template (une chaîne opaque) ;
 *   - `comparer(templateA, templateB)` : Promise<number> retournant une similarité 0..1.
 *
 * Les images brutes ne doivent jamais sortir du SDK : ne renvoyer que des
 * templates opaques, jamais des pixels.
 */

const crypto = require("crypto");
const path = require("path");

class LecteurSimulation {
  constructor() {
    this.id = `SIM-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    this.reference = Array.from({ length: 32 }, (_, indexe) => ((indexe * 37) % 97) / 97);
  }

  async initialiser() {
    return this.id;
  }

  async capturer() {
    const bruit = () => (crypto.randomInt(-100, 101) / 100) * 0.01;
    return this.reference.map(valeur => Math.max(0, Math.min(1, valeur + bruit())).toFixed(4)).join(",");
  }

  async comparer(templateA, templateB) {
    const a = String(templateA).split(",").map(Number);
    const b = String(templateB).split(",").map(Number);
    if (a.length !== b.length || a.length === 0 || a.some(Number.isNaN) || b.some(Number.isNaN)) return 0;
    const ecartMoyen = a.reduce((somme, valeur, indexe) => somme + Math.abs(valeur - b[indexe]), 0) / a.length;
    return Math.max(0, 1 - ecartMoyen * 10);
  }
}

async function creerLecteur() {
  const cheminSdk = process.env.RHCL_FINGERPRINT_SDK;
  if (cheminSdk) {
    const moduleChemin = path.resolve(cheminSdk);
    const module = require(moduleChemin);
    if (typeof module.creerLecteur !== "function") {
      throw new Error(`Le SDK ${moduleChemin} n'expose pas creerLecteur().`);
    }
    const lecteur = await module.creerLecteur();
    if (
      !lecteur ||
      typeof lecteur.capturer !== "function" ||
      typeof lecteur.comparer !== "function" ||
      !lecteur.id
    ) {
      throw new Error("SDK incompatible : id, capturer() et comparer() sont requis.");
    }
    if (typeof lecteur.initialiser === "function") await lecteur.initialiser();
    return { lecteur, mode: "sdk" };
  }

  if (process.env.RHCL_ALLOW_SIMULATION !== "1") {
    throw new Error(
      "Aucun SDK fabricant configuré. Définissez RHCL_FINGERPRINT_SDK ou RHCL_ALLOW_SIMULATION=1 pour un test local.",
    );
  }
  const lecteur = new LecteurSimulation();
  await lecteur.initialiser();
  return { lecteur, mode: "simulation" };
}

module.exports = { creerLecteur, LecteurSimulation };
