/** Utilitaires cryptographiques locaux (WebCrypto uniquement). */

export function base64url(octets: Uint8Array): string {
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlVersOctets(valeur: string): Uint8Array {
  const normalise = valeur.replace(/-/g, "+").replace(/_/g, "/");
  const binaire = atob(normalise.padEnd(Math.ceil(normalise.length / 4) * 4, "="));
  return Uint8Array.from(binaire, caractere => caractere.charCodeAt(0));
}

export async function empreinteSha256(texte: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return base64url(new Uint8Array(digest));
}

export function octetsAleatoiresBase64url(nombreOctets: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(nombreOctets)));
}

/** Matricule lisible et unique, attribué automatiquement à chaque compte. */
export function genererMatricule(): string {
  const octets = crypto.getRandomValues(new Uint8Array(6));
  const suffixe = Array.from(octets, octet => octet.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `RHCL-${new Date().getFullYear()}-${suffixe}`;
}

/** Code à six chiffres, généré localement et jamais stocké en clair. */
export function codeAleatoire6(): string {
  const octets = crypto.getRandomValues(new Uint8Array(4));
  const valeur = new DataView(octets.buffer, octets.byteOffset, octets.byteLength).getUint32(0);
  return String((valeur % 900_000) + 100_000);
}
