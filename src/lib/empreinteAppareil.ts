/**
 * Empreinte réelle via le capteur biométrique de l'appareil (WebAuthn /
 * authentificateur de plateforme). Aucun SDK fabricant n'est nécessaire : le
 * doigt est reconnu par le système de l'appareil, et seul l'identifiant opaque
 * du credential est conservé (chiffré avec le modèle biométrique local).
 */

function enBase64Url(donnees: ArrayBuffer | Uint8Array): string {
  const octets = donnees instanceof Uint8Array ? donnees : new Uint8Array(donnees);
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function depuisBase64Url(valeur: string): Uint8Array {
  const complete = valeur.replace(/-/g, "+").replace(/_/g, "/");
  const rembourrage = complete.length % 4 ? "=".repeat(4 - (complete.length % 4)) : "";
  const binaire = atob(complete + rembourrage);
  return Uint8Array.from(binaire, caractere => caractere.charCodeAt(0));
}

function nouveauDefi(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/** WebAuthn n'est utilisable qu'en contexte sécurisé (HTTPS ou localhost). */
export function empreinteAppareilDisponible(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator.credentials?.create === "function"
  );
}

/**
 * Enrôle le capteur de l'appareil. Le template opaque retourné est stocké dans
 * `biometries` comme une modalité « empreinte » avec `lecteur_id = webauthn`.
 */
export async function enrollerEmpreinteAppareil(
  utilisateurId: string,
  email: string,
): Promise<{ lecteurId: string; templates: string[] }> {
  if (!empreinteAppareilDisponible()) {
    throw new Error("Capteur biométrique indisponible : ouvrez le poste en HTTPS.");
  }
  const identifiantUtilisateur = new TextEncoder().encode(utilisateurId).slice(0, 64);
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: nouveauDefi(),
      rp: { name: "RHConnect Lite", id: location.hostname },
      user: {
        id: identifiantUtilisateur,
        name: email,
        displayName: email,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
        residentKey: "discouraged",
      },
      attestation: "none",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) throw new Error("Enrôlement annulé ou refusé par l'appareil.");
  return { lecteurId: "webauthn", templates: [enBase64Url(credential.rawId)] };
}

/** Vérification 1:1 : l'appareil demande réellement le doigt (ou équivalent). */
export async function verifierEmpreinteAppareil(
  templates: string[],
): Promise<{ ok: boolean; message: string }> {
  if (!empreinteAppareilDisponible()) {
    return { ok: false, message: "Capteur biométrique indisponible : ouvrez le poste en HTTPS." };
  }
  const identifiant = templates[0];
  if (!identifiant) return { ok: false, message: "Aucune empreinte de l'appareil enregistrée." };

  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: nouveauDefi(),
      allowCredentials: [{ type: "public-key", id: depuisBase64Url(identifiant) }],
      userVerification: "required",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) return { ok: false, message: "Vérification annulée ou refusée par l'appareil." };
  const reconnu = enBase64Url(credential.rawId) === identifiant;
  return {
    ok: reconnu,
    message: reconnu ? "Empreinte de l'appareil reconnue." : "Empreinte non reconnue sur cet appareil.",
  };
}

/**
 * Identification 1:N : l'appareil demande une seule pose et désigne le
 * credential reconnu parmi tous les employés enrôlés sur ce poste.
 */
export async function identifierEmpreinteAppareilMulti(
  candidats: Array<{ utilisateurId: string; templates: string[] }>,
): Promise<{ ok: boolean; utilisateurId?: string; message: string }> {
  if (!empreinteAppareilDisponible()) {
    return { ok: false, message: "Capteur biométrique indisponible : ouvrez le poste en HTTPS." };
  }
  const identifiants = candidats
    .map(candidat => candidat.templates[0])
    .filter((valeur): valeur is string => Boolean(valeur));
  if (!identifiants.length) {
    return { ok: false, message: "Aucune empreinte de l'appareil enregistrée." };
  }

  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge: nouveauDefi(),
      allowCredentials: identifiants.map(identifiant => ({
        type: "public-key" as const,
        id: depuisBase64Url(identifiant),
      })),
      userVerification: "required",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) return { ok: false, message: "Vérification annulée ou refusée par l'appareil." };
  const brut = enBase64Url(credential.rawId);
  const trouve = candidats.find(candidat => candidat.templates[0] === brut);
  if (!trouve) return { ok: false, message: "Empreinte non reconnue sur cet appareil." };
  return { ok: true, utilisateurId: trouve.utilisateurId, message: "Empreinte de l'appareil reconnue." };
}
