/**
 * Registre central des codes d'activation RHConnect Lite.
 *
 * ⚠️  Ce fichier est le SEUL endroit à modifier si le classeur d'activation
 * change : remplacez `spreadsheetId` par le nouvel identifiant (ou l'URL
 * complète) et `sheetName` par le nom de l'onglet. Le serveur Node et le Worker
 * Cloudflare lisent tous les deux ces valeurs.
 *
 * L'identifiant est fixé côté serveur : un poste ne peut jamais fournir un
 * autre classeur d'activation depuis le navigateur.
 */

/** Extrait l'identifiant d'une URL Google Sheets ou d'un identifiant brut. */
function extraireIdentifiant(valeur) {
  const texte = String(valeur || "").trim();
  const depuisUrl = texte.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (depuisUrl) return depuisUrl[1];
  if (/^[A-Za-z0-9_-]{10,150}$/.test(texte)) return texte;
  return texte;
}

export const ACTIVATION_CONFIG = {
  /** Classeur « Configuration » contenant l'onglet CodeActivation. */
  spreadsheetId: extraireIdentifiant(
    "1O5oJ-uO6vV9ZZnkIfFGKeP05fDqXG-Bl1UicBQIQKNQ",
  ),
  /** Nom de l'onglet qui contient les codes. */
  sheetName: "CodeActivation",
  /** Ordre exact des colonnes A:G. */
  colonnes: [
    "id",
    "Code d'activation",
    "Mise à jour",
    "Utilisateurs max",
    "Date limite de mise à jour",
    "Utilisé le",
    "Installation",
  ],
  /** Longueur d'un code, hors espaces et tirets de saisie. */
  codeLongueur: 12,
};

/** Nombre de codes générés par le script d'initialisation. */
export const ACTIVATION_GENERATION = {
  nombre: 50,
  utilisateursMax: 10,
  dateLimite: "2027-12-31",
  maj: true,
};
