/**
 * Copie quotidienne de `presence-local.db` sur le poste.
 *
 * Le dossier est choisi une seule fois via l'API File System Access, puis son
 * handle est conservé dans IndexedDB. La copie est déclenchée chaque matin à
 * l'heure configurée lorsque l'application est ouverte ; si le poste était éteint,
 * la copie manquée est faite à la prochaine ouverture. Le navigateur ne fournit
 * pas le chemin absolu du dossier, seulement son nom.
 */

import { exporterBase, journaliser } from "./db";

const NOM_BASE_IDB = "rhcl-sauvegarde-auto";
const MAGASIN = "dossiers";
const CLE_DOSSIER = "principal";
const CLE_CONFIG = "rhcl_sauvegarde_auto";
const SOUS_DOSSIER = "RHConnect-Lite-Sauvegardes";
const HEURE_DEFAUT = "06:00";
const EVENEMENT = "rhcl:sauvegarde-auto-modifiee";
const REGEX_HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface FichierAccessible {
  write(donnees: Uint8Array | Blob): Promise<void>;
  close(): Promise<void>;
}

interface FichierHandle {
  createWritable(): Promise<FichierAccessible>;
}

interface DossierHandle {
  readonly name: string;
  getFileHandle(nom: string, options?: { create?: boolean }): Promise<FichierHandle>;
  getDirectoryHandle(nom: string, options?: { create?: boolean }): Promise<DossierHandle>;
  queryPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

interface FenetreAvecDossier extends Window {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
    id?: string;
  }) => Promise<DossierHandle>;
}

interface Configuration {
  actif: boolean;
  heure: string;
  derniereCopie: string | null;
  dernierFichier: string | null;
  dernierEchec: string | null;
}

export interface EtatSauvegardeAuto {
  disponible: boolean;
  configure: boolean;
  actif: boolean;
  heure: string;
  dossier: string | null;
  destination: string | null;
  derniereCopie: string | null;
  dernierFichier: string | null;
  dernierEchec: string | null;
  prochaineCopie: string | null;
}

function configurationParDefaut(): Configuration {
  return {
    actif: true,
    heure: HEURE_DEFAUT,
    derniereCopie: null,
    dernierFichier: null,
    dernierEchec: null,
  };
}

function estDisponible(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof indexedDB !== "undefined" &&
    typeof (window as FenetreAvecDossier).showDirectoryPicker === "function"
  );
}

function notifierChangement(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EVENEMENT));
  }
}

/** Abonnement utilisé par la page Paramètres pour afficher l'état en direct. */
export function surChangementSauvegardeAuto(callback: () => void): () => void {
  window.addEventListener(EVENEMENT, callback);
  return () => window.removeEventListener(EVENEMENT, callback);
}

function lireConfiguration(): Configuration {
  const valeur = configurationParDefaut();
  if (typeof localStorage === "undefined") return valeur;
  try {
    const brut = localStorage.getItem(CLE_CONFIG);
    if (!brut) return valeur;
    const donnees = JSON.parse(brut) as Partial<Configuration>;
    return {
      actif: typeof donnees.actif === "boolean" ? donnees.actif : valeur.actif,
      heure:
        typeof donnees.heure === "string" && REGEX_HEURE.test(donnees.heure)
          ? donnees.heure
          : valeur.heure,
      derniereCopie:
        typeof donnees.derniereCopie === "string" ? donnees.derniereCopie : null,
      dernierFichier:
        typeof donnees.dernierFichier === "string" ? donnees.dernierFichier : null,
      dernierEchec: typeof donnees.dernierEchec === "string" ? donnees.dernierEchec : null,
    };
  } catch {
    return valeur;
  }
}

function ecrireConfiguration(configuration: Configuration): void {
  localStorage.setItem(CLE_CONFIG, JSON.stringify(configuration));
  notifierChangement();
}

function ouvrirBaseDossiers(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const demande = indexedDB.open(NOM_BASE_IDB, 1);
    demande.onupgradeneeded = () => {
      if (!demande.result.objectStoreNames.contains(MAGASIN)) {
        demande.result.createObjectStore(MAGASIN);
      }
    };
    demande.onsuccess = () => resolve(demande.result);
    demande.onerror = () => reject(demande.error ?? new Error("Ouverture IndexedDB impossible."));
  });
}

async function lireDossier(): Promise<DossierHandle | null> {
  if (!estDisponible()) return null;
  const base = await ouvrirBaseDossiers();
  try {
    return await new Promise<DossierHandle | null>((resolve, reject) => {
      const demande = base.transaction(MAGASIN, "readonly").objectStore(MAGASIN).get(CLE_DOSSIER);
      demande.onsuccess = () => resolve((demande.result as DossierHandle | undefined) ?? null);
      demande.onerror = () => reject(demande.error ?? new Error("Lecture du dossier impossible."));
    });
  } finally {
    base.close();
  }
}

async function ecrireDossier(dossier: DossierHandle): Promise<void> {
  const base = await ouvrirBaseDossiers();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = base.transaction(MAGASIN, "readwrite");
      transaction.objectStore(MAGASIN).put(dossier, CLE_DOSSIER);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Enregistrement du dossier impossible."));
    });
  } finally {
    base.close();
  }
}

function cleJour(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function prochaineDate(heure: string): Date {
  const [heures, minutes] = heure.split(":").map(Number);
  const date = new Date();
  date.setHours(heures, minutes, 0, 0);
  if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  return date;
}

async function verifierPermission(dossier: DossierHandle): Promise<boolean> {
  if (!dossier.queryPermission) return true;
  const actuelle = await dossier.queryPermission({ mode: "readwrite" });
  if (actuelle === "granted") return true;
  if (actuelle === "denied" || !dossier.requestPermission) return false;
  return (await dossier.requestPermission({ mode: "readwrite" })) === "granted";
}

export async function lireEtatSauvegardeAuto(): Promise<EtatSauvegardeAuto> {
  const configuration = lireConfiguration();
  const dossier = await lireDossier();
  return {
    disponible: estDisponible(),
    configure: Boolean(dossier),
    actif: configuration.actif && Boolean(dossier),
    heure: configuration.heure,
    dossier: dossier?.name ?? null,
    destination: dossier
      ? `${dossier.name}/${SOUS_DOSSIER}/presence-local-AAAA-MM-JJ.db`
      : null,
    derniereCopie: configuration.derniereCopie,
    dernierFichier: configuration.dernierFichier,
    dernierEchec: configuration.dernierEchec,
    prochaineCopie:
      configuration.actif && dossier ? prochaineDate(configuration.heure).toISOString() : null,
  };
}

/** Ouvre le sélecteur de dossier une fois, puis mémorise son handle. */
export async function configurerDossierSauvegarde(): Promise<EtatSauvegardeAuto> {
  const fenetre = window as FenetreAvecDossier;
  if (!fenetre.showDirectoryPicker) {
    throw new Error("Ce navigateur ne permet pas de choisir un dossier de sauvegarde.");
  }
  const dossier = await fenetre.showDirectoryPicker({ mode: "readwrite", id: "rhcl-sauvegarde" });
  const dossierCopies = await dossier.getDirectoryHandle(SOUS_DOSSIER, { create: true });
  if (!(await verifierPermission(dossierCopies))) {
    throw new Error("Autorisation d'écriture refusée pour ce dossier.");
  }
  await ecrireDossier(dossier);
  const configuration = lireConfiguration();
  ecrireConfiguration({ ...configuration, actif: true, dernierEchec: null });
  planifier();
  return lireEtatSauvegardeAuto();
}

export async function definirHeureSauvegarde(heure: string): Promise<EtatSauvegardeAuto> {
  if (!REGEX_HEURE.test(heure)) throw new Error("Choisissez une heure valide (HH:MM).");
  const configuration = lireConfiguration();
  ecrireConfiguration({ ...configuration, heure });
  planifier();
  return lireEtatSauvegardeAuto();
}

export async function activerSauvegardeAuto(actif: boolean): Promise<EtatSauvegardeAuto> {
  const dossier = await lireDossier();
  if (!dossier) throw new Error("Choisissez d'abord le dossier de sauvegarde.");
  if (actif && !(await verifierPermission(dossier))) {
    throw new Error("Autorisation d'écriture à renouveler : choisissez à nouveau le dossier.");
  }
  const configuration = lireConfiguration();
  ecrireConfiguration({ ...configuration, actif, dernierEchec: actif ? null : configuration.dernierEchec });
  planifier();
  return lireEtatSauvegardeAuto();
}

let promesseCopie: Promise<EtatSauvegardeAuto> | null = null;

async function ecrireCopie(): Promise<{ date: string; nom: string }> {
  const dossier = await lireDossier();
  if (!dossier) throw new Error("Aucun dossier de sauvegarde choisi.");
  if (!(await verifierPermission(dossier))) {
    throw new Error("Autorisation d'écriture à renouveler : choisissez à nouveau le dossier.");
  }

  const octets = await exporterBase();
  const dossierCopies = await dossier.getDirectoryHandle(SOUS_DOSSIER, { create: true });
  const date = new Date();
  const nom = `presence-local-${cleJour(date)}.db`;
  const fichier = await dossierCopies.getFileHandle(nom, { create: true });
  const accessible = await fichier.createWritable();
  try {
    await accessible.write(octets);
  } finally {
    await accessible.close();
  }
  await journaliser("sauvegarde_auto", nom, `${dossier.name}/${SOUS_DOSSIER}`);
  return { date: date.toISOString(), nom: `${dossier.name}/${SOUS_DOSSIER}/${nom}` };
}

/** Écrit la copie immédiatement (aussi utilisée par le bouton « Tester »). */
export async function copierSauvegardeMaintenant(): Promise<EtatSauvegardeAuto> {
  if (promesseCopie) return promesseCopie;
  promesseCopie = (async () => {
    try {
      const copie = await ecrireCopie();
      const configuration = lireConfiguration();
      ecrireConfiguration({
        ...configuration,
        derniereCopie: copie.date,
        dernierFichier: copie.nom,
        dernierEchec: null,
      });
    } catch (erreur) {
      const message = erreur instanceof Error ? erreur.message : String(erreur);
      const configuration = lireConfiguration();
      ecrireConfiguration({ ...configuration, dernierEchec: message });
      throw erreur;
    } finally {
      promesseCopie = null;
    }
    return lireEtatSauvegardeAuto();
  })();
  return promesseCopie;
}

let minuteur: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let demarre = false;

function planifier(): void {
  const courant = ++generation;
  if (minuteur) clearTimeout(minuteur);
  minuteur = null;
  if (!demarre || typeof window === "undefined") return;

  const configuration = lireConfiguration();
  if (!configuration.actif) return;

  void (async () => {
    try {
      const dossier = await lireDossier();
      if (courant !== generation || !dossier) return;

      const [heures, minutes] = configuration.heure.split(":").map(Number);
      const cible = new Date();
      cible.setHours(heures, minutes, 0, 0);
      const dernierJour = configuration.derniereCopie
        ? cleJour(new Date(configuration.derniereCopie))
        : null;
      const dejaCopieAujourdhui = dernierJour === cleJour(new Date());

      if (!dejaCopieAujourdhui && Date.now() >= cible.getTime()) {
        minuteur = setTimeout(() => {
          minuteur = null;
          void copierSauvegardeMaintenant()
            .catch(() => undefined)
            .finally(() => planifier());
        }, 4000);
        return;
      }

      const prochaine = prochaineDate(configuration.heure);
      minuteur = setTimeout(() => {
        minuteur = null;
        void copierSauvegardeMaintenant()
          .catch(() => undefined)
          .finally(() => planifier());
      }, Math.max(1000, prochaine.getTime() - Date.now()));
    } catch {
      /* Une configuration inaccessible ne doit pas empêcher le démarrage. */
    }
  })();
}

/** À appeler une seule fois au lancement de l'application. */
export function demarrerSauvegardeAuto(): void {
  if (demarre || typeof window === "undefined") return;
  demarre = true;
  planifier();
}
