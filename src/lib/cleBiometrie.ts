/**
 * Clé AES-GCM locale non extractible, conservée dans IndexedDB (jamais dans la
 * base SQLite, jamais dans le bundle). Les modèles biométriques sont chiffrés
 * avec cette clé avant écriture dans `biometries`.
 */

import { base64url, base64urlVersOctets } from "./crypto";

const NOM_BASE = "rhcl-biometrie";
const MAGASIN = "cles";
const IDENTIFIANT = "aes-gcm-local";

function ouvrirBase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const demande = indexedDB.open(NOM_BASE, 1);
    demande.onupgradeneeded = () => {
      if (!demande.result.objectStoreNames.contains(MAGASIN)) {
        demande.result.createObjectStore(MAGASIN);
      }
    };
    demande.onsuccess = () => resolve(demande.result);
    demande.onerror = () => reject(demande.error ?? new Error("Ouverture IndexedDB impossible."));
  });
}

export async function obtenirCleBiometrie(): Promise<CryptoKey> {
  const base = await ouvrirBase();
  try {
    const existante = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const demande = base.transaction(MAGASIN, "readonly").objectStore(MAGASIN).get(IDENTIFIANT);
      demande.onsuccess = () => resolve(demande.result as CryptoKey | undefined);
      demande.onerror = () => reject(demande.error ?? new Error("Lecture de clé impossible."));
    });
    if (existante) return existante;

    const cle = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    await new Promise<void>((resolve, reject) => {
      const transaction = base.transaction(MAGASIN, "readwrite");
      transaction.objectStore(MAGASIN).put(cle, IDENTIFIANT);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Écriture de clé impossible."));
    });
    return cle;
  } finally {
    base.close();
  }
}

export async function chiffrerModele(modele: unknown): Promise<{ chiffre: string; iv: string }> {
  const cle = await obtenirCleBiometrie();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const octets = new TextEncoder().encode(JSON.stringify(modele));
  const chiffre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cle, octets);
  return { chiffre: base64url(new Uint8Array(chiffre)), iv: base64url(iv) };
}

export async function dechiffrerModele<T>(chiffre: string, iv: string): Promise<T> {
  const cle = await obtenirCleBiometrie();
  const octets = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64urlVersOctets(iv) as BufferSource },
    cle,
    base64urlVersOctets(chiffre) as BufferSource,
  );
  return JSON.parse(new TextDecoder().decode(octets)) as T;
}
