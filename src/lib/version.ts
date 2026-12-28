/**
 * Version de l'application et mise à jour manuelle.
 *
 * Aucune mise à jour automatique : le service worker installe la nouvelle
 * version en attente, mais l'ancienne reste active tant que l'Admin n'a pas
 * cliqué sur « Mettre à jour » (et seulement si le code d'activation l'autorise).
 */

import { useEffect, useState } from "react";
import type { LivraisonNotes } from "./notesVersion";

export const VERSION_APP = __VERSION_APP__;
export const DATE_BUILD = __DATE_BUILD__;

/** Affichage compact : « v1.2.0 · 12/12/2026 ». */
export const VERSION_AFFICHEE = `v${VERSION_APP} · ${DATE_BUILD}`;

export interface VersionDistante {
  version: string;
  buildDate: string;
  notes?: string[];
  historique?: LivraisonNotes[];
}

/** Lit `version.json` sur le réseau (le service worker ne le met pas en cache). */
export async function lireVersionDistante(): Promise<VersionDistante | null> {
  try {
    const reponse = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!reponse.ok) return null;
    const corps = (await reponse.json()) as Partial<VersionDistante>;
    if (typeof corps.version !== "string") return null;
    const notes = Array.isArray(corps.notes)
      ? corps.notes.filter((item): item is string => typeof item === "string")
      : undefined;
    const historique = Array.isArray(corps.historique)
      ? corps.historique
          .filter(
            (item): item is LivraisonNotes =>
              Boolean(item) &&
              typeof item.version === "string" &&
              Array.isArray(item.notes),
          )
          .map(item => ({
            version: item.version,
            notes: item.notes.filter(
              (ligne): ligne is string => typeof ligne === "string",
            ),
          }))
      : undefined;
    return { version: corps.version, buildDate: String(corps.buildDate ?? ""), notes, historique };
  } catch {
    return null;
  }
}

/**
 * Vrai si le serveur annonce une version différente de celle en cours. La
 * comparaison porte sur la version sémantique et la date de build : un simple
 * redéploiement du même numéro reste ainsi détecté.
 */
export async function miseAJourDisponible(): Promise<boolean> {
  const distante = await lireVersionDistante();
  if (!distante) return false;
  return distante.version !== VERSION_APP || distante.buildDate !== DATE_BUILD;
}

/**
 * Surveille en arrière-plan l'annonce d'une nouvelle version (au chargement,
 * toutes les 5 minutes, au retour de l'onglet et au regain de focus) afin que
 * l'AppBar puisse signaler immédiatement qu'une mise à jour est disponible.
 * Renvoie les informations de la version distante, ou null si l'app est à jour.
 */
export function useMiseAJourDisponible(): VersionDistante | null {
  const [distante, setDistante] = useState<VersionDistante | null>(null);

  useEffect(() => {
    let actif = true;
    const verifier = async () => {
      const annonce = await lireVersionDistante();
      if (!actif) return;
      setDistante(
        annonce && (annonce.version !== VERSION_APP || annonce.buildDate !== DATE_BUILD)
          ? annonce
          : null,
      );
    };
    const surVisibilite = () => {
      if (document.visibilityState === "visible") void verifier();
    };
    void verifier();
    const intervalle = window.setInterval(verifier, 300_000);
    window.addEventListener("focus", verifier);
    document.addEventListener("visibilitychange", surVisibilite);
    return () => {
      actif = false;
      window.clearInterval(intervalle);
      window.removeEventListener("focus", verifier);
      document.removeEventListener("visibilitychange", surVisibilite);
    };
  }, []);

  return distante;
}

function attendreInstalle(travailleur: ServiceWorker): Promise<void> {
  if (travailleur.state === "installed") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const verifier = () => {
      if (travailleur.state === "installed") resolve();
      else if (travailleur.state === "redundant") {
        reject(new Error("L'installation de la mise à jour a échoué. Réessayez."));
      }
    };
    travailleur.addEventListener("statechange", verifier);
    verifier();
  });
}

export type ResultatMiseAJour = "a_jour" | "mise_a_jour";

/**
 * Applique la mise à jour en attente : récupère un éventuel nouveau service
 * worker, lui demande de prendre la main, puis recharge la page. À n'appeler
 * qu'après validation du droit de mise à jour dans Paramètres.
 */
export async function appliquerMiseAJour(): Promise<ResultatMiseAJour> {
  if (!("serviceWorker" in navigator)) {
    throw new Error("La mise à jour hors ligne n'est pas disponible dans ce navigateur.");
  }
  const enregistrement = await navigator.serviceWorker.getRegistration();
  if (!enregistrement) {
    throw new Error("Application non enregistrée : impossible de mettre à jour.");
  }

  /* Un nouveau service worker peut déjà attendre (téléchargé en arrière-plan
     lors d'une navigation). Sinon on force la vérification. */
  let travailleur = enregistrement.waiting || enregistrement.installing;
  if (!travailleur) {
    try {
      await enregistrement.update();
    } catch {
      /* Hors connexion : on retombe sur l'état connu. */
    }
    travailleur = enregistrement.waiting || enregistrement.installing;
  }

  const distante = await lireVersionDistante().catch(() => null);
  if (!travailleur) {
    if (!distante) {
      throw new Error("Impossible de vérifier la version : connexion requise.");
    }
    if (distante.version === VERSION_APP && distante.buildDate === DATE_BUILD) {
      return "a_jour";
    }
    throw new Error(
      "Une version plus récente est annoncée mais son installation n'est pas prête. Réessayez dans quelques instants.",
    );
  }

  await attendreInstalle(travailleur);
  travailleur.postMessage({ type: "SKIP_WAITING" });

  await new Promise<void>(resolve => {
    let termine = false;
    const finir = () => {
      if (termine) return;
      termine = true;
      resolve();
    };
    navigator.serviceWorker.addEventListener("controllerchange", finir, { once: true });
    /* Filet de sécurité : la page se recharge même si l'événement tarde. */
    window.setTimeout(finir, 4000);
  });

  window.location.reload();
  return "mise_a_jour";
}
