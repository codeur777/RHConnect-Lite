/**
 * Chiffrement des clés de comptes de service avant stockage dans D1.
 *
 * La clé `CLE_CHIFFREMENT` est un secret Worker (32 octets encodés en base64).
 * Elle n'est jamais écrite dans le dépôt ni dans la base. Sans elle, un export
 * de D1 ne permet pas de récupérer les fichiers JSON des comptes Google.
 *
 * Format stocké : `v1:<iv base64>:<chiffré base64>` (AES-256-GCM).
 * Le module utilise uniquement WebCrypto : il fonctionne dans le Worker comme
 * dans Node 22 pour le script d'import local.
 */

const ALGORITHME = "AES-GCM";
const LONGUEUR_IV = 12;

function base64VersOctets(texte) {
  const binaire = atob(String(texte));
  const octets = new Uint8Array(binaire.length);
  for (let index = 0; index < binaire.length; index += 1) octets[index] = binaire.charCodeAt(index);
  return octets;
}

function octetsVersBase64(octets) {
  let binaire = "";
  const bloc = 0x8000;
  for (let index = 0; index < octets.length; index += bloc) {
    binaire += String.fromCharCode(...octets.subarray(index, index + bloc));
  }
  return btoa(binaire);
}

/** Vérifie qu'une clé base64 fait bien 32 octets (AES-256). */
export function cleChiffrementValide(valeur) {
  try {
    return base64VersOctets(valeur).length === 32;
  } catch {
    return false;
  }
}

async function importerCle(cleBase64, usages) {
  if (!cleChiffrementValide(cleBase64)) {
    throw new Error(
      "CLE_CHIFFREMENT invalide : elle doit contenir exactement 32 octets encodés en base64.",
    );
  }
  return crypto.subtle.importKey("raw", base64VersOctets(cleBase64), ALGORITHME, false, usages);
}

/** Chiffre un texte (le JSON du compte de service). */
export async function chiffrerSecret(cleBase64, texte) {
  const cle = await importerCle(cleBase64, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(LONGUEUR_IV));
  const chiffre = await crypto.subtle.encrypt(
    { name: ALGORITHME, iv },
    cle,
    new TextEncoder().encode(String(texte)),
  );
  return `v1:${octetsVersBase64(iv)}:${octetsVersBase64(new Uint8Array(chiffre))}`;
}

/** Déchiffre un secret produit par `chiffrerSecret`. */
export async function dechiffrerSecret(cleBase64, valeur) {
  const parties = String(valeur || "").split(":");
  if (parties.length !== 3 || parties[0] !== "v1") {
    throw new Error("Secret chiffré illisible : format attendu v1:<iv>:<chiffré>.");
  }
  const cle = await importerCle(cleBase64, ["decrypt"]);
  const clair = await crypto.subtle.decrypt(
    { name: ALGORITHME, iv: base64VersOctets(parties[1]) },
    cle,
    base64VersOctets(parties[2]),
  );
  return new TextDecoder().decode(clair);
}

/** Génère une clé de chiffrement prête à être enregistrée comme secret Worker. */
export function genererCleChiffrement() {
  return octetsVersBase64(crypto.getRandomValues(new Uint8Array(32)));
}
