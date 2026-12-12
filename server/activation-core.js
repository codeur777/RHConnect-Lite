/**
 * Règles pures des codes d'activation, partagées par l'API Node locale et par
 * le Worker Cloudflare. Aucune dépendance à Google, à Node ou au navigateur :
 * uniquement la normalisation, la lecture des lignes et les autorisations.
 */

import { ACTIVATION_CONFIG } from "./activation-config.js";

/**
 * Alphabet lisible : ni O/0 ni I/1 (confusion à la saisie).
 * 24 lettres + 8 chiffres = 32 symboles.
 */
export const ALPHABET_CODE = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 12 caractères, uniquement l'alphabet lisible, insensible à la casse. */
export const CODE_ACTIVATION_REGEX = new RegExp(
  `^[${ALPHABET_CODE}]{${ACTIVATION_CONFIG.codeLongueur}}$`,
);

/** Erreur métier avec un code stable et un statut HTTP associé. */
export class ActivationErreur extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "ActivationErreur";
    this.code = code;
    this.status = status;
  }
}

/** Retire espaces, tirets et ponctuation, puis passe en majuscules. */
export function normaliserCode(valeur) {
  return String(valeur ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Vrai si le code fait 12 caractères de l'alphabet autorisé. */
export function codeValide(valeur) {
  return CODE_ACTIVATION_REGEX.test(normaliserCode(valeur));
}

/** Affichage groupé lisible : K7M2-P9QX-4TRW. */
export function formaterCode(valeur) {
  const propre = normaliserCode(valeur);
  return propre.replace(/(.{4})(?=.)/g, "$1-");
}

/** Code masqué pour les journaux et l'interface. */
export function masquerCode(valeur) {
  const propre = normaliserCode(valeur);
  if (propre.length < 4) return "••••";
  return `••••-••••-${propre.slice(-4)}`;
}

/** Génère un code aléatoire de 12 caractères lisibles. */
export function genererCodeActivation() {
  const octets = new Uint8Array(ACTIVATION_CONFIG.codeLongueur);
  globalThis.crypto.getRandomValues(octets);
  let code = "";
  for (const octet of octets) code += ALPHABET_CODE[octet % ALPHABET_CODE.length];
  return code;
}

const VALEURS_VRAIES = new Set(["true", "vrai", "oui", "yes", "1", "x", "ok"]);

/** Accepte TRUE/OUI/1 renvoyés par Google Sheets ou saisis à la main. */
export function parseBooleen(valeur) {
  if (typeof valeur === "boolean") return valeur;
  return VALEURS_VRAIES.has(String(valeur ?? "").trim().toLowerCase());
}

function dateIsoUtc(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Date du jour au format AAAA-MM-JJ dans le fuseau du serveur. */
export function dateAujourdHui(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * Google Sheets renvoie parfois un numéro de série (jours depuis 1899-12-30),
 * parfois une chaîne DD/MM/YYYY ou AAAA-MM-JJ. Les trois formes sont gérées.
 */
export function parseDateLimite(valeur) {
  if (valeur === null || valeur === undefined) return null;
  const texte = String(valeur).trim();
  if (!texte) return null;

  if (/^\d+(\.\d+)?$/.test(texte)) {
    const serie = Number(texte);
    if (!Number.isFinite(serie) || serie <= 0) return null;
    const date = new Date(Math.round((serie - 25569) * 86400 * 1000));
    if (Number.isNaN(date.getTime())) return null;
    return dateIsoUtc(date);
  }

  const iso = texte.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const francais = texte.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (francais) {
    let annee = Number(francais[3]);
    if (annee < 100) annee += 2000;
    const mois = Number(francais[2]);
    const jour = Number(francais[1]);
    if (mois < 1 || mois > 12 || jour < 1 || jour > 31) return null;
    return `${String(annee).padStart(4, "0")}-${String(mois).padStart(2, "0")}-${String(
      jour,
    ).padStart(2, "0")}`;
  }

  const date = new Date(texte);
  if (Number.isNaN(date.getTime())) return null;
  return dateIsoUtc(date);
}

/**
 * Transforme une ligne A:G du Sheet en objet métier.
 * `numero` est le numéro de ligne réel dans le classeur (1 = en-tête).
 */
export function analyserLigneActivation(valeurs, numero = 0) {
  const colonnes = Array.isArray(valeurs) ? valeurs : [];
  const maxBrut = Number(String(colonnes[3] ?? "").replace(",", "."));
  return {
    numero,
    id: String(colonnes[0] ?? "").trim(),
    code: normaliserCode(colonnes[1]),
    maj: parseBooleen(colonnes[2]),
    utilisateurs_max:
      Number.isFinite(maxBrut) && maxBrut > 0 ? Math.floor(maxBrut) : null,
    date_limite: parseDateLimite(colonnes[4]),
    utilise_le: String(colonnes[5] ?? "").trim() || null,
    installation: String(colonnes[6] ?? "").trim() || null,
  };
}

/** Payload stocké chiffré sur le poste et affiché dans Paramètres. */
export function construireActivation(ligne, installation = null, maintenant = new Date()) {
  const aujourdHui = dateAujourdHui(maintenant);
  return {
    code: ligne.code || "",
    id: ligne.id || null,
    utilisateurs_max: ligne.utilisateurs_max ?? null,
    maj: Boolean(ligne.maj),
    date_limite: ligne.date_limite || null,
    maj_autorisee:
      Boolean(ligne.maj) &&
      Boolean(ligne.date_limite) &&
      aujourdHui <= ligne.date_limite,
    deja_utilise: Boolean(ligne.utilise_le || ligne.installation),
    installation: ligne.installation || null,
    verifie_le: maintenant.toISOString(),
  };
}

/** Une ligne est consommée dès qu'une date ou une installation est présente. */
export function estDejaUtilisee(ligne) {
  return Boolean(ligne?.utilise_le || ligne?.installation);
}
