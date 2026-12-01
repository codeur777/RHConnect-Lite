/**
 * Bandeau d'état affiché sur l'écran de pointage.
 *
 * Objectif : que le personnel n'ait pas besoin d'ouvrir la page « Pointages »
 * pour savoir si ses pointages sont bien arrivés dans le Google Sheet.
 *
 * Il n'apparaît que lorsqu'il y a quelque chose à dire :
 * - hors connexion (avec ou sans pointages en attente) ;
 * - en ligne mais avec des pointages pas encore synchronisés.
 */

import { useState } from "react";
import { useFile } from "../../context/FileContext";
import { synchroniserMaintenant } from "../../lib/sync";

function phrase(nombre: number): string {
  return nombre === 1 ? "1 pointage en attente" : `${nombre} pointages en attente`;
}

function IconeHorsLigne() {
  return (
    <svg
      className="size-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 2l20 20" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0" />
      <path d="M5 13a10 10 0 0 1 5.2-2.7" />
      <path d="M14.6 10.3A10 10 0 0 1 19 13" />
      <path d="M2 8.8A15 15 0 0 1 8 5.2" />
      <path d="M14 5.6c3 .5 5.7 1.7 8 3.2" />
      <path d="M12 20h.01" />
    </svg>
  );
}

function IconeAttente() {
  return (
    <svg
      className="size-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 7v5l3 2" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

export default function BandeauSynchronisation() {
  const { enLigne, enAttente, enErreur, rafraichir } = useFile();
  const [enCours, setEnCours] = useState(false);

  /* Rien à signaler : écran de pointage inchangé. */
  if (enLigne && enAttente === 0) return null;

  const horsLigne = !enLigne;

  async function synchroniserMaintenantDepuisLeBandeau() {
    setEnCours(true);
    try {
      await synchroniserMaintenant({ declencheur: "bandeau" });
    } catch {
      /* L'échec est déjà visible via le compteur ; pas de toast ici. */
    } finally {
      await rafraichir().catch(() => undefined);
      setEnCours(false);
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        horsLigne
          ? "flex flex-wrap items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
          : "flex flex-wrap items-start gap-3 rounded-2xl border border-sky-300 bg-sky-50 px-4 py-3 text-sky-900 dark:border-sky-700/60 dark:bg-sky-950/50 dark:text-sky-100"
      }
    >
      <span className="mt-0.5 shrink-0">{horsLigne ? <IconeHorsLigne /> : <IconeAttente />}</span>

      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {horsLigne ? (enAttente > 0 ? `Hors connexion — ${phrase(enAttente)}` : "Hors connexion") : phrase(enAttente)}
        </p>
        <p className="mt-0.5 text-sm opacity-90">
          {horsLigne
            ? enAttente > 0
              ? "Le pointage reste possible : les lignes partent au Google Sheet dès le retour du réseau."
              : "Le pointage reste possible et rien n'est perdu : la synchronisation reprendra au retour du réseau."
            : enErreur > 0
              ? `${enErreur === 1 ? "1 pointage a" : `${enErreur} pointages ont`} échoué. Nouvelle tentative automatique avec un délai croissant.`
              : "Enregistrés sur ce poste, pas encore écrits dans le Google Sheet. Synchronisation automatique en cours."}
        </p>
      </div>

      {enLigne && (
        <button
          type="button"
          onClick={synchroniserMaintenantDepuisLeBandeau}
          disabled={enCours}
          className="shrink-0 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500 dark:text-sky-950 dark:hover:bg-sky-400"
        >
          {enCours ? "Synchronisation…" : "Synchroniser maintenant"}
        </button>
      )}
    </div>
  );
}
