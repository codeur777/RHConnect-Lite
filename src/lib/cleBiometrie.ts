/**
 * Clé AES-GCM locale non extractible, conservée dans IndexedDB (jamais dans la
 * base SQLite, jamais dans le bundle). Les modèles biométriques sont chiffrés
 * avec cette clé avant écriture dans `biometries`.
 *
 * La clé n'est pas incluse dans l'export `.db` : restaurer la base sur un autre
 * navigateur ou une autre origine rend les modèles illisibles. Dans ce cas,
 * `dechiffrerModele` lève une erreur explicite et l'Admin doit réinitialiser
 * puis ré-enrôler l'employé.
 */

import { base64url, base64urlVersOctets } from "./crypto";

const NOM_BASE = "rhcl-biometrie";
const MAGASIN = "cles";
const IDENTIFIANT = "aes-gcm-local";

export class CleBiometrieAbsenteError extends Error {
  constructor() {
    super(
      "Clé biométrique locale absente : les modèles enregistrés sont illisibles. Réinitialisez la biométrie puis ré-enrôlez l'employé.",
    );
    this.name = "CleBiometrieAbsenteError";
  }
}

export class ModeleBiometrieIllisibleError extends Error {
  constructor(detail = "donnée corrompue ou clé différente") {
    super(
      `Modèle biométrique illisible (${detail}). Réinitialisez la biométrie puis ré-enrôlez l'employé.`,
    );
    this.name = "ModeleBiometrieIllisibleError";
  }
}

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

let cleMemoire: CryptoKey | null = null;
let promesseLecture: Promise<CryptoKey | null> | null = null;
let promesseCreation: Promise<CryptoKey> | null = null;

async function lireCleStockee(): Promise<CryptoKey | null> {
  const base = await ouvrirBase();
  try {
    const cle = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const demande = base.transaction(MAGASIN, "readonly").objectStore(MAGASIN).get(IDENTIFIANT);
      demande.onsuccess = () => resolve(demande.result as CryptoKey | undefined);
      demande.onerror = () => reject(demande.error ?? new Error("Lecture de clé impossible."));
    });
    return cle ?? null;
  } finally {
    base.close();
  }
}

async function creerEtStockerCle(): Promise<CryptoKey> {
  const base = await ouvrirBase();
  try {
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

async function chargerCle(): Promise<CryptoKey | null> {
  if (cleMemoire) return cleMemoire;
  if (!promesseLecture) {
    promesseLecture = lireCleStockee()
      .then(cle => {
        if (cle) cleMemoire = cle;
        return cle;
      })
      .finally(() => {
        promesseLecture = null;
      });
  }
  return promesseLecture;
}

/** Crée la clé si elle n'existe pas (enrôlement). */
export async function obtenirCleBiometrie(): Promise<CryptoKey> {
  const existante = await chargerCle();
  if (existante) return existante;
  if (!promesseCreation) {
    promesseCreation = creerEtStockerCle()
      .then(cle => {
        cleMemoire = cle;
        return cle;
      })
      .finally(() => {
        promesseCreation = null;
      });
  }
  return promesseCreation;
}

export async function chiffrerModele(modele: unknown): Promise<{ chiffre: string; iv: string }> {
  const cle = await obtenirCleBiometrie();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const octets = new TextEncoder().encode(JSON.stringify(modele));
  const chiffre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cle, octets);
  return { chiffre: base64url(new Uint8Array(chiffre)), iv: base64url(iv) };
}

/**
 * Déchiffre sans jamais créer de clé : une clé absente signifie que les modèles
 * stockés proviennent d'un autre navigateur/origine et sont illisibles.
 */
export async function dechiffrerModele<T>(chiffre: string, iv: string): Promise<T> {
  const cle = await chargerCle();
  if (!cle) throw new CleBiometrieAbsenteError();

  let octets: ArrayBuffer;
  try {
    octets = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64urlVersOctets(iv) as BufferSource },
      cle,
      base64urlVersOctets(chiffre) as BufferSource,
    );
  } catch (erreur) {
    throw new ModeleBiometrieIllisibleError(erreur instanceof Error ? erreur.message : String(erreur));
  }

  try {
    return JSON.parse(new TextDecoder().decode(octets)) as T;
  } catch {
    throw new ModeleBiometrieIllisibleError("JSON invalide");
  }
}
