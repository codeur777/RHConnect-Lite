/**
 * Activation du poste et quota d'employés.
 *
 * Le code d'activation vient d'un classeur central lu par le serveur. Une fois
 * l'installation réussie, la réponse (quota, mise à jour autorisée, date
 * limite) est chiffrée en AES-GCM puis conservée dans SQLite. La clé AES reste
 * dans IndexedDB, non exportable : une copie du fichier SQLite seule ne suffit
 * pas à lire ou falsifier l'activation.
 */

import { base64url, base64urlVersOctets } from "./crypto";
import { ecrireMeta, lireMeta, query, run } from "./db";
import { enTetesInstallation } from "./installation";

/** Réponse métier renvoyée par `/api/activation/*`. */
export interface Activation {
  code: string;
  id: string | null;
  utilisateurs_max: number | null;
  maj: boolean;
  date_limite: string | null;
  maj_autorisee: boolean;
  deja_utilise: boolean;
  installation: string | null;
  verifie_le: string;
}

export interface QuotaEmployes {
  utilises: number;
  maximum: number | null;
  atteint: boolean;
}

const NOM_BASE_IDB = "rhcl-activation";
const VERSION_IDB = 1;
const MAGASIN = "cles";
const CLE_ACTIVATION = "activation";
const META_CONSOMMATION_EN_ATTENTE = "activation_consommation_en_attente";

let promesseCle: Promise<CryptoKey> | null = null;

/* ------------------------------------------------------------------ */
/* Clé AES-GCM non exportable (IndexedDB)                              */
/* ------------------------------------------------------------------ */

function ouvrirIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const requete = indexedDB.open(NOM_BASE_IDB, VERSION_IDB);
    requete.onupgradeneeded = () => {
      const base = requete.result;
      if (!base.objectStoreNames.contains(MAGASIN)) base.createObjectStore(MAGASIN);
    };
    requete.onsuccess = () => resolve(requete.result);
    requete.onerror = () => reject(requete.error ?? new Error("IndexedDB indisponible."));
  });
}

function lireCleExistante(base: IDBDatabase): Promise<CryptoKey | null> {
  return new Promise((resolve, reject) => {
    const transaction = base.transaction(MAGASIN, "readonly");
    const requete = transaction.objectStore(MAGASIN).get(CLE_ACTIVATION);
    requete.onsuccess = () => resolve((requete.result as CryptoKey) ?? null);
    requete.onerror = () => reject(requete.error ?? new Error("Lecture de la clé impossible."));
  });
}

function ecrireCle(base: IDBDatabase, cle: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = base.transaction(MAGASIN, "readwrite");
    transaction.objectStore(MAGASIN).put(cle, CLE_ACTIVATION);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Enregistrement de la clé impossible."));
  });
}

/** Récupère la clé locale ou en crée une seule (non exportable). */
function obtenirCle(): Promise<CryptoKey> {
  if (!promesseCle) {
    promesseCle = (async () => {
      const base = await ouvrirIdb();
      try {
        const existante = await lireCleExistante(base);
        if (existante) return existante;
        const cle = await crypto.subtle.generateKey(
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        );
        await ecrireCle(base, cle);
        return cle;
      } finally {
        base.close();
      }
    })().catch(erreur => {
      promesseCle = null;
      throw erreur;
    });
  }
  return promesseCle;
}

/* ------------------------------------------------------------------ */
/* Chiffrement / déchiffrement du payload d'activation                 */
/* ------------------------------------------------------------------ */

export interface ActivationChiffree {
  payloadChiffre: string;
  iv: string;
}

export async function chiffrerActivation(activation: Activation): Promise<ActivationChiffree> {
  const cle = await obtenirCle();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const clair = new TextEncoder().encode(JSON.stringify(activation));
  const chiffre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cle, clair);
  return {
    payloadChiffre: base64url(new Uint8Array(chiffre)),
    iv: base64url(iv),
  };
}

async function dechiffrerActivation(payloadChiffre: string, iv: string): Promise<Activation> {
  const cle = await obtenirCle();
  const clair = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64urlVersOctets(iv) },
    cle,
    base64urlVersOctets(payloadChiffre),
  );
  return JSON.parse(new TextDecoder().decode(clair)) as Activation;
}

/** Code masqué pour l'interface (jamais réaffiché en clair après saisie). */
export function masquerCodeActivation(code: string): string {
  const propre = String(code ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (propre.length < 4) return "••••";
  return `••••-••••-${propre.slice(-4)}`;
}

/** Date locale AAAA-MM-JJ (la date limite du classeur est une date civile). */
function dateDuJourLocal(): string {
  const maintenant = new Date();
  return `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, "0")}-${String(
    maintenant.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * Droit de mise à jour recalculé localement : le cache peut dater d'avant la
 * date limite. Il faut à la fois l'autorisation du classeur et une date valide.
 */
export function miseAJourAutorisee(activation: Activation | null): boolean {
  if (!activation?.maj || !activation.date_limite) return false;
  return dateDuJourLocal() <= activation.date_limite;
}

/* ------------------------------------------------------------------ */
/* Persistance locale (SQLite)                                         */
/* ------------------------------------------------------------------ */

/** Écrit l'activation chiffrée, en écrasant l'éventuelle précédente. */
export async function enregistrerActivation(activation: Activation): Promise<void> {
  const { payloadChiffre, iv } = await chiffrerActivation(activation);
  await run(
    `INSERT INTO activation (id, payload_chiffre, iv, maj_le)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       payload_chiffre = excluded.payload_chiffre,
       iv = excluded.iv,
       maj_le = excluded.maj_le`,
    [payloadChiffre, iv, new Date().toISOString()],
  );
}

/** Lit l'activation locale, ou null si absente, illisible ou clé perdue. */
export async function lireActivationLocale(): Promise<Activation | null> {
  const lignes = await query<{ payload_chiffre: string; iv: string }>(
    "SELECT payload_chiffre, iv FROM activation WHERE id = 1",
  );
  const ligne = lignes[0];
  if (!ligne) return null;
  try {
    return await dechiffrerActivation(ligne.payload_chiffre, ligne.iv);
  } catch {
    /* Clé IndexedDB effacée ou payload altéré : le poste redevient « non
       activé » sans bloquer l'application. */
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Appels serveur                                                      */
/* ------------------------------------------------------------------ */

function messageErreur(corps: { erreur?: string; detail?: string }): string {
  if (corps.erreur === "code_invalide") return "Code d'activation invalide.";
  if (corps.detail) return corps.detail;
  return "Vérification du code d'activation momentanément impossible. Réessayez.";
}

async function posterActivation(
  action: "verifier" | "consommer",
  code: string,
): Promise<Activation> {
  let reponse: Response;
  try {
    reponse = await fetch(`/api/activation/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await enTetesInstallation()) },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new Error("Serveur injoignable : impossible de vérifier le code d'activation.");
  }

  const corps = (await reponse.json().catch(() => ({}))) as {
    ok?: boolean;
    activation?: Activation;
    erreur?: string;
    detail?: string;
  };
  if (!reponse.ok || !corps.activation) throw new Error(messageErreur(corps));
  return corps.activation;
}

/** Vérifie un code sans le consommer (test du wizard, renouvellement). */
export function verifierCodeActivation(code: string): Promise<Activation> {
  return posterActivation("verifier", code);
}

/** Consomme un code : la ligne passe au rouge dans le classeur central. */
export function consommerCodeActivation(code: string): Promise<Activation> {
  return posterActivation("consommer", code);
}

/**
 * Vérifie et enregistre un nouveau code (renouvellement depuis Paramètres).
 * Le classeur n'est consommé qu'à la prochaine synchronisation d'installation.
 */
export async function activerNouveauCode(code: string): Promise<Activation> {
  const activation = await verifierCodeActivation(code);
  await enregistrerActivation(activation);
  await ecrireMeta(META_CONSOMMATION_EN_ATTENTE, "1");
  return activation;
}

/**
 * Relit le classeur pour le code déjà enregistré et rafraîchit le cache chiffré
 * (quota et autorisation de mise à jour à jour sans changer de code).
 */
export async function rafraichirActivation(): Promise<Activation | null> {
  const locale = await lireActivationLocale();
  if (!locale) return null;
  const activation = await verifierCodeActivation(locale.code);
  await enregistrerActivation(activation);
  return activation;
}

/**
 * Signale au classeur que l'installation a réussi. Le code n'est consommé
 * qu'APRÈS une installation locale complète. En cas d'échec réseau, un drapeau
 * `meta` permet de réessayer plus tard.
 */
export async function consommerActivationInstallee(code: string): Promise<void> {
  const activation = await consommerCodeActivation(code);
  await enregistrerActivation(activation);
  await ecrireMeta(META_CONSOMMATION_EN_ATTENTE, "");
}

/** Réessaie une consommation restée en attente (démarrage ou Paramètres). */
export async function reessayerConsommation(): Promise<boolean> {
  if ((await lireMeta(META_CONSOMMATION_EN_ATTENTE)) !== "1") return false;
  const locale = await lireActivationLocale();
  if (!locale) {
    await ecrireMeta(META_CONSOMMATION_EN_ATTENTE, "");
    return false;
  }
  try {
    await consommerActivationInstallee(locale.code);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Quota d'employés                                                    */
/* ------------------------------------------------------------------ */

/** Tous les employés (actifs et inactifs), hors compte Admin. */
export async function compterEmployes(): Promise<number> {
  const lignes = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'employe'",
  );
  return Number(lignes[0]?.n ?? 0);
}

export async function quotaEmployes(): Promise<QuotaEmployes> {
  const activation = await lireActivationLocale();
  const utilises = await compterEmployes();
  const maximum = activation?.utilisateurs_max ?? null;
  return {
    utilises,
    maximum,
    atteint: maximum !== null && utilises >= maximum,
  };
}

/** Vérifie le quota avant une création ; lève une erreur lisible si atteint. */
export async function exigerQuotaDisponible(): Promise<void> {
  const quota = await quotaEmployes();
  if (quota.atteint) {
    throw new Error(
      `Quota atteint : ${quota.utilises}/${quota.maximum} employés. ` +
        "Renouvelez le code d'activation dans Paramètres pour augmenter la limite.",
    );
  }
}

/* ------------------------------------------------------------------ */
/* Identifiant d'installation (affichage / diagnostic)                 */
/* ------------------------------------------------------------------ */

/** Empreinte courte du jeton d'installation (même valeur que dans le Sheet). */
export async function empreinteInstallation(): Promise<string> {
  const enTetes = await enTetesInstallation();
  const jeton = enTetes["X-RHConnect-Installation"] || "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jeton));
  return [...new Uint8Array(digest)]
    .map(octet => octet.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}
