/**
 * Identifiant automatique de l'installation du poste.
 *
 * Ce jeton n'est jamais saisi par l'utilisateur : il est généré par le
 * navigateur, conservé dans la base locale `meta` et envoyé à l'API dans
 * l'en-tête `X-RHConnect-Installation`. Il permet à une seule API de servir
 * plusieurs clients sans mélanger leurs classeurs ni leurs pointages.
 *
 * Ce n'est PAS un code client : il n'est communiqué à personne et n'apparaît
 * dans aucun parcours utilisateur.
 */

import { ecrireMeta, lireMeta } from "./db";

const CLE_META = "installation_token";
const FORMAT_JETON = /^[A-Za-z0-9_-]{32,128}$/;
const EN_TETE = "X-RHConnect-Installation";

let promesseJeton: Promise<string> | null = null;

function jetonAleatoire(): string {
  const octets = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Lit le jeton existant ou en crée un seul, même si plusieurs
 * synchronisations démarrent en parallèle.
 */
export function obtenirJetonInstallation(): Promise<string> {
  if (!promesseJeton) {
    promesseJeton = (async () => {
      const existant = await lireMeta(CLE_META);
      if (existant && FORMAT_JETON.test(existant)) return existant;
      const jeton = jetonAleatoire();
      await ecrireMeta(CLE_META, jeton);
      return jeton;
    })().catch(erreur => {
      promesseJeton = null;
      throw erreur;
    });
  }
  return promesseJeton;
}

/**
 * Vide le cache mémoire du jeton. À appeler juste après l'import d'une base :
 * la sauvegarde contient son propre `installation_token`, qui doit remplacer
 * celui qui était éventuellement déjà en mémoire.
 */
export function reinitialiserJetonInstallation(): void {
  promesseJeton = null;
}

/** En-têtes à ajouter à toutes les requêtes API liées à une installation. */
export async function enTetesInstallation(): Promise<Record<string, string>> {
  return { [EN_TETE]: await obtenirJetonInstallation() };
}
