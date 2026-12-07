/**
 * Accès à la base SQLite locale via le Web Worker.
 * Aucun accès direct à l'OPFS depuis le thread principal.
 */

export interface EtatBase {
  version: string;
  base: string;
  moteur: string;
  stockage: string;
  schema: string;
}

export interface EtapeTransaction {
  sql: string;
  bind?: unknown[];
}

type Action =
  | "init"
  | "query"
  | "run"
  | "exec"
  | "transaction"
  | "exportFile"
  | "importFile"
  | "annulerImport"
  | "confirmerImport"
  | "vider";

let worker: Worker | null = null;
let compteur = 0;
let promesseOuverture: Promise<EtatBase> | null = null;

/**
 * Version de schéma attendue. Doit suivre `SCHEMA_VERSION` du worker SQLite.
 * Sert à détecter un worker resté en cache après un déploiement.
 */
const SCHEMA_ATTENDU = 7;

/**
 * URL du worker versionnée. Le suffixe évite qu'un ancien service worker
 * (cache-first) ou le cache HTTP resservent un script périmé sans colonne
 * `photo`.
 */
function urlWorker(): string {
  return `/workers/sqlite-worker.js?rhcl=${SCHEMA_ATTENDU}`;
}

const enAttente = new Map<
  number,
  { resolve: (valeur: unknown) => void; reject: (erreur: Error) => void }
>();

function envoyer<T>(action: Action, params: Record<string, unknown> = {}): Promise<T> {
  if (!worker) {
    if (typeof Worker === "undefined") {
      return Promise.reject(new Error("Les Web Workers ne sont pas disponibles dans ce navigateur."));
    }
    worker = new Worker(urlWorker(), { type: "module" });

    worker.onmessage = (evenement: MessageEvent) => {
      const reponse = evenement.data as { id: number; ok: boolean; result?: unknown; error?: string };
      const attente = enAttente.get(reponse.id);
      if (!attente) return;
      enAttente.delete(reponse.id);
      if (reponse.ok) attente.resolve(reponse.result);
      else attente.reject(new Error(reponse.error || "Erreur SQLite locale."));
    };

    worker.onerror = (evenement: ErrorEvent) => {
      const erreur = new Error(evenement.message || "Erreur du worker SQLite.");
      for (const attente of enAttente.values()) attente.reject(erreur);
      enAttente.clear();
      worker = null;
      promesseOuverture = null;
    };
  }

  return new Promise<T>((resolve, reject) => {
    const id = ++compteur;
    enAttente.set(id, {
      resolve: valeur => resolve(valeur as T),
      reject,
    });
    worker!.postMessage({ id, action, params });
  });
}

/** Ferme le worker courant sans toucher à la promesse d'ouverture en cours. */
function arreterWorker(raison: string): void {
  const erreur = new Error(raison);
  for (const attente of enAttente.values()) attente.reject(erreur);
  enAttente.clear();
  worker?.terminate();
  worker = null;
}

/**
 * Répare une base locale restée sur un ancien schéma : un service worker ou un
 * cache HTTP a pu servir un `sqlite-worker.js` périmé. L'URL versionnée du
 * worker suffit généralement à contourner ce cache ; sinon, on purge caches et
 * service workers avant de réessayer.
 */
async function reparerBaseObsolete(schemaLu: string): Promise<EtatBase> {
  console.warn(
    `[db] Schéma local ${schemaLu} obsolète (attendu ${SCHEMA_ATTENDU}) : redémarrage du worker SQLite.`,
  );

  /* 1. Relance avec l'URL versionnée, qui ne correspond à aucune entrée de
     cache de l'ancien service worker. */
  arreterWorker("Worker SQLite redémarré après mise à jour du schéma.");
  try {
    const etat = await envoyer<EtatBase>("init");
    if (Number(etat.schema) >= SCHEMA_ATTENDU) {
      console.info("[db] Base locale mise à jour.");
      return etat;
    }
  } catch {
    /* Réparation complète tentée ci-dessous. */
  }

  /* 2. Purge des caches et des service workers, puis nouvelle tentative. */
  try {
    if (typeof caches !== "undefined") {
      const noms = await caches.keys();
      await Promise.all(noms.map(nom => caches.delete(nom)));
    }
  } catch {
    /* Cache API indisponible : le worker versionné contourne le cache. */
  }

  try {
    if ("serviceWorker" in navigator) {
      const enregistrements = await navigator.serviceWorker.getRegistrations();
      await Promise.all(enregistrements.map(enregistrement => enregistrement.unregister()));
    }
  } catch {
    /* Service worker indisponible : sans effet sur la base locale. */
  }

  arreterWorker("Worker SQLite redémarré après purge des caches.");

  const etat = await envoyer<EtatBase>("init");
  if (Number(etat.schema) < SCHEMA_ATTENDU) {
    throw new Error(
      `Base locale obsolète (schéma ${etat.schema}, attendu ${SCHEMA_ATTENDU}). ` +
        "Fermez tous les onglets RHConnect puis rouvrez l'application.",
    );
  }
  return etat;
}

async function ouvrirBaseFiabilisee(): Promise<EtatBase> {
  const etat = await envoyer<EtatBase>("init");
  const schema = Number(etat.schema);
  if (!Number.isFinite(schema) || schema >= SCHEMA_ATTENDU) return etat;
  return reparerBaseObsolete(etat.schema);
}

/** Ouvre (ou crée) la base SQLite locale dans l'OPFS. */
export function ouvrirBase(): Promise<EtatBase> {
  if (!promesseOuverture) {
    promesseOuverture = ouvrirBaseFiabilisee().catch((erreur: Error) => {
      promesseOuverture = null;
      throw erreur;
    });
  }
  return promesseOuverture;
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  bind: unknown[] = [],
): Promise<T[]> {
  await ouvrirBase();
  return envoyer<T[]>("query", { sql, bind });
}

export async function run(sql: string, bind: unknown[] = []): Promise<{ changes: number }> {
  await ouvrirBase();
  return envoyer<{ changes: number }>("run", { sql, bind });
}

export async function exec(sql: string): Promise<{ ok: boolean }> {
  await ouvrirBase();
  return envoyer<{ ok: boolean }>("exec", { sql });
}

/** Applique plusieurs instructions en une seule transaction atomique. */
export async function transaction(etapes: EtapeTransaction[]): Promise<{ ok: boolean }> {
  await ouvrirBase();
  return envoyer<{ ok: boolean }>("transaction", { sqls: etapes });
}

export async function exporterBase(): Promise<Uint8Array> {
  await ouvrirBase();
  const resultat = await envoyer<{ bytes: number[] }>("exportFile");
  return new Uint8Array(resultat.bytes);
}

export async function importerBase(
  bytes: Uint8Array,
  options: { marquerRestauration?: boolean } = {},
): Promise<{ ok: boolean }> {
  return envoyer<{ ok: boolean }>("importFile", {
    /* Le clone structuré du Web Worker transporte directement le tableau typé :
       éviter Array.from() sur une sauvegarde de plusieurs mégaoctets. */
    bytes,
    marquerRestauration: options.marquerRestauration === true,
  });
}

/** Annule le dernier import et remet la base d'avant la restauration. */
export async function annulerImport(): Promise<{ ok: boolean }> {
  return envoyer<{ ok: boolean }>("annulerImport");
}

/** Libère la sauvegarde temporaire après une restauration validée. */
export async function confirmerImport(): Promise<{ ok: boolean }> {
  return envoyer<{ ok: boolean }>("confirmerImport");
}

export async function viderBase(): Promise<{ ok: boolean }> {
  await ouvrirBase();
  return envoyer<{ ok: boolean }>("vider");
}

export async function lireMeta(cle: string): Promise<string | null> {
  const lignes = await query<{ valeur: string }>("SELECT valeur FROM meta WHERE cle = ?", [cle]);
  return lignes[0]?.valeur ?? null;
}

export async function ecrireMeta(cle: string, valeur: string): Promise<void> {
  await run(
    "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    [cle, valeur],
  );
}

export async function journaliser(action: string, cible = "", detail = ""): Promise<void> {
  await run("INSERT INTO journal (id, action, cible, detail, date) VALUES (?, ?, ?, ?, ?)", [
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    action,
    cible,
    detail,
    new Date().toISOString(),
  ]);
}
