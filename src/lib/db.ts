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
const enAttente = new Map<
  number,
  { resolve: (valeur: unknown) => void; reject: (erreur: Error) => void }
>();

function envoyer<T>(action: Action, params: Record<string, unknown> = {}): Promise<T> {
  if (!worker) {
    if (typeof Worker === "undefined") {
      return Promise.reject(new Error("Les Web Workers ne sont pas disponibles dans ce navigateur."));
    }
    worker = new Worker("/workers/sqlite-worker.js", { type: "module" });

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

/** Ouvre (ou crée) la base SQLite locale dans l'OPFS. */
export function ouvrirBase(): Promise<EtatBase> {
  if (!promesseOuverture) {
    promesseOuverture = envoyer<EtatBase>("init").catch((erreur: Error) => {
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
