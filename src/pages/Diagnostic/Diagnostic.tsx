import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronLeftIcon, LockIcon } from "../../icons";
import { ouvrirBase, viderBase, type EtatBase } from "../../lib/db";
import { estBloque, lireEtatPoste, type EtatPoste } from "../../lib/etatPoste";

function dateFr(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("fr-FR");
}

function Carte({
  titre,
  valeur,
  detail,
  ok,
}: {
  titre: string;
  valeur: string;
  detail?: string;
  ok?: boolean;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">{titre}</h2>
        {ok !== undefined && (
          <span
            className={`size-2.5 rounded-full ${ok ? "bg-green-500" : "bg-red-500"}`}
            aria-hidden="true"
          />
        )}
      </div>
      <p className="mt-3 text-lg font-semibold text-gray-900 dark:text-white">{valeur}</p>
      {detail && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{detail}</p>}
    </div>
  );
}

export default function Diagnostic() {
  const [etatBase, setEtatBase] = useState<EtatBase | null>(null);
  const [etat, setEtat] = useState<EtatPoste | null>(null);
  const [blocage, setBlocage] = useState<{ bloque: boolean; raison?: string; message: string }>({
    bloque: false,
    message: "Vérification en cours…",
  });
  const [enLigne, setEnLigne] = useState<boolean | null>(null);
  const [installe, setInstalle] = useState(false);
  const [occupe, setOccupe] = useState(false);

  const verifierEtat = useCallback(async () => {
    setEtatBase(await ouvrirBase());
    setEtat(await lireEtatPoste());
    setBlocage(await estBloque());

    try {
      const reponse = await fetch("/api/sante", { cache: "no-store" });
      setEnLigne(reponse.ok);
    } catch {
      setEnLigne(false);
    }
  }, []);

  useEffect(() => {
    verifierEtat().catch(erreur => {
      setBlocage({ bloque: true, raison: "erreur_init", message: String(erreur) });
    });
    setInstalle(
      typeof window !== "undefined" &&
        (window.matchMedia("(display-mode: standalone)").matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true),
    );
  }, [verifierEtat]);

  const nettoyer = async () => {
    setOccupe(true);
    try {
      await viderBase();
      await verifierEtat();
    } finally {
      setOccupe(false);
    }
  };

  /* La navigation reste accessible : l'utilisateur peut toujours revenir au
     pointage ou relancer la vérification sans être enfermé dans un écran plein. */
  if (blocage.bloque) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm dark:border-red-900 dark:bg-gray-900">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300">
          <LockIcon className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">Diagnostic — poste bloqué</h1>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">{blocage.message}</p>
        {blocage.raison && (
          <p className="mt-2 font-mono text-xs text-gray-400">Motif : {blocage.raison}</p>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => verifierEtat().catch(() => undefined)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            Réessayer la vérification
          </button>
          <Link
            to="/pointage"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <ChevronLeftIcon className="size-4" aria-hidden="true" />
            Retour au pointage
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 text-gray-900 dark:text-white md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Diagnostic</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              État du socle : PWA, SQLite locale et Google Sheets
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/pointage"
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <ChevronLeftIcon className="size-4" aria-hidden="true" />
              Retour au pointage
            </Link>
            <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 dark:bg-brand-950 dark:text-brand-200">
              Réservé Admin
            </span>
          </div>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Carte
            titre="Plateforme"
            valeur={enLigne === null ? "…" : enLigne ? "En ligne" : "Hors ligne"}
            detail="Proxy Google Sheets"
            ok={enLigne ?? undefined}
          />
          <Carte
            titre="Base locale"
            valeur={etatBase ? etatBase.moteur : "…"}
            detail={etatBase ? `${etatBase.stockage} · v${etatBase.version}` : "Ouverture en cours"}
            ok={Boolean(etatBase)}
          />
          <Carte
            titre="PWA"
            valeur={installe ? "Installée" : "Navigateur"}
            detail={installe ? "Mode standalone" : "Installable depuis le site"}
            ok={installe}
          />
          <Carte
            titre="File locale"
            valeur={etat ? `${etat.compteur_non_sync} / 50` : "…"}
            detail="Pointages en attente de synchronisation"
            ok={etat ? etat.compteur_non_sync < 50 : undefined}
          />
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="text-base font-semibold">Configuration Google Sheet</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Le classeur est saisi directement lors de l'installation. Aucun code client n'est
              demandé ni vérifié.
            </p>
            <button
              type="button"
              onClick={() => verifierEtat().catch(() => undefined)}
              className="mt-5 rounded-lg bg-brand-600 px-5 py-3 text-sm font-medium text-white hover:bg-brand-700"
            >
              Actualiser l'état
            </button>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="text-base font-semibold">Contrôles locaux</h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Dernière connexion Sheets</dt>
                <dd className="text-right">{dateFr(etat?.derniere_connexion_sheets)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Dernière heure serveur vue</dt>
                <dd className="text-right">{dateFr(etat?.date_max_vue)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Heure serveur synchronisée</dt>
                <dd className="text-right">{dateFr(etat?.heure_serveur_sync)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500 dark:text-gray-400">Pointages non synchronisés</dt>
                <dd className="text-right">{etat?.compteur_non_sync ?? 0}</dd>
              </div>
            </dl>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={nettoyer}
                disabled={occupe}
                className="rounded-lg border border-red-300 px-4 py-2 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950"
              >
                Effacer les données de test
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
