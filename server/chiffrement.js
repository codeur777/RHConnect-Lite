/**
 * Chiffrement des informations de configuration côté API Node locale.
 *
 * Même format que `worker/chiffrement.js` : AES-256-GCM, clé de 32 octets
 * encodée en base64, sortie `v1:<iv base64>:<chiffré+tag base64>`.
 * Les deux implémentations sont interchangeables, ce qui permet de tester
 * qu'une valeur chiffrée par le Worker est lisible par l'API et inversement.
 *
 * Côté Node, la clé provient de `CLE_CHIFFREMENT` ou, à défaut, d'un fichier
 * local `server/data/cle-chiffrement.txt` (jamais versionné).
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHME = "aes-256-gcm";
const LONGUEUR_IV = 12;
const LONGUEUR_TAG = 16;

function versOctets(cleBase64) {
  const octets = Buffer.from(String(cleBase64 || ""), "base64");
  if (octets.length !== 32) {
    throw new Error(
      "CLE_CHIFFREMENT invalide : elle doit contenir exactement 32 octets encodés en base64.",
    );
  }
  return octets;
}

/** Vérifie qu'une clé base64 fait bien 32 octets (AES-256). */
export function cleChiffrementValide(valeur) {
  try {
    return Buffer.from(String(valeur || ""), "base64").length === 32;
  } catch {
    return false;
  }
}

/** Chiffre un texte (identifiant de classeur, nom d'onglet, etc.). */
export function chiffrerSecret(cleBase64, texte) {
  const cle = versOctets(cleBase64);
  const iv = randomBytes(LONGUEUR_IV);
  const chiffreur = createCipheriv(ALGORITHME, cle, iv);
  const chiffre = Buffer.concat([chiffreur.update(String(texte), "utf8"), chiffreur.final()]);
  const tag = chiffreur.getAuthTag();
  return `v1:${iv.toString("base64")}:${Buffer.concat([chiffre, tag]).toString("base64")}`;
}

/** Déchiffre un secret produit par `chiffrerSecret` (ou par le Worker). */
export function dechiffrerSecret(cleBase64, valeur) {
  const parties = String(valeur || "").split(":");
  if (parties.length !== 3 || parties[0] !== "v1") {
    throw new Error("Secret chiffré illisible : format attendu v1:<iv>:<chiffré>.");
  }
  const iv = Buffer.from(parties[1], "base64");
  const donnees = Buffer.from(parties[2], "base64");
  if (iv.length !== LONGUEUR_IV || donnees.length <= LONGUEUR_TAG) {
    throw new Error("Secret chiffré illisible : IV ou données invalides.");
  }
  const dechiffreur = createDecipheriv(ALGORITHME, versOctets(cleBase64), iv);
  dechiffreur.setAuthTag(donnees.subarray(donnees.length - LONGUEUR_TAG));
  return Buffer.concat([
    dechiffreur.update(donnees.subarray(0, donnees.length - LONGUEUR_TAG)),
    dechiffreur.final(),
  ]).toString("utf8");
}

/** Génère une clé de chiffrement prête à être conservée hors du dépôt. */
export function genererCleChiffrement() {
  return randomBytes(32).toString("base64");
}
