/**
 * Signature des licences Ed25519.
 * La clé privée ne quitte jamais le serveur ; seule la clé publique peut être
 * épinglée dans la PWA.
 */

import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "data");
const DOSSIER_CLES = join(DOSSIER_DONNEES, "keys");
const CHEMIN_PRIVE = join(DOSSIER_CLES, "licence-private.pem");
const CHEMIN_PUBLIC = join(DOSSIER_CLES, "licence-public.pem");

let privee = null;
let publique = null;

/** Génère la paire de clés au premier lancement, puis la recharge. */
export function chargerCles() {
  if (privee && publique) return { privee, publique };

  mkdirSync(DOSSIER_CLES, { recursive: true });

  if (!existsSync(CHEMIN_PRIVE) || !existsSync(CHEMIN_PUBLIC)) {
    const paire = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    writeFileSync(CHEMIN_PRIVE, paire.privateKey, { mode: 0o600 });
    writeFileSync(CHEMIN_PUBLIC, paire.publicKey, { mode: 0o644 });
  }

  privee = readFileSync(CHEMIN_PRIVE, "utf8");
  publique = readFileSync(CHEMIN_PUBLIC, "utf8");
  return { privee, publique };
}

export function clePubliquePem() {
  return chargerCles().publique;
}

/** Construit et signe la charge utile de licence pour un client. */
export function signerLicence(client) {
  const { privee } = chargerCles();

  const charge = {
    v: 1,
    code: client.code,
    statut: client.statut,
    expire_le: client.expire_le,
    reactivation_le: client.reactivation_le || null,
    server_time: new Date().toISOString(),
    nonce: randomUUID(),
  };

  const octets = Buffer.from(JSON.stringify(charge), "utf8");
  const signature = sign(null, octets, privee);

  return {
    charge: octets.toString("base64url"),
    signature: signature.toString("base64url"),
  };
}
