import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { InfoIcon } from "../../icons";
import { selectionnerNotesMiseAJour } from "../../lib/notesVersion";
import { VERSION_AFFICHEE, VERSION_APP, DATE_BUILD, type VersionDistante } from "../../lib/version";

interface Props {
  ouvert: boolean;
  distante: VersionDistante | null;
  chargementInfos: boolean;
  occupe: boolean;
  onValider: () => void | Promise<void>;
  onAnnuler: () => void;
}

/**
 * Récapitulatif des nouveautés avant toute mise à jour : aucune installation ne
 * démarre tant que l'utilisateur n'a pas cliqué sur « Valider la mise à jour ».
 */
export default function MiseAJourDialog({
  ouvert,
  distante,
  chargementInfos,
  occupe,
  onValider,
  onAnnuler,
}: Props) {
  const boutonAnnuler = useRef<HTMLButtonElement>(null);
  const annulerRef = useRef(onAnnuler);
  annulerRef.current = onAnnuler;

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) annulerRef.current();
    };
    document.addEventListener("keydown", gererTouche);
    boutonAnnuler.current?.focus();
    return () => document.removeEventListener("keydown", gererTouche);
  }, [ouvert, occupe]);

  const groupesNotes = useMemo(
    () =>
      selectionnerNotesMiseAJour({
        versionInstallee: VERSION_APP,
        versionDistante: distante?.version ?? null,
        notesDistantes: distante?.notes,
        historique: distante?.historique,
      }),
    [distante],
  );

  if (!ouvert) return null;

  const dejaAJour = Boolean(
    distante && distante.version === VERSION_APP && distante.buildDate === DATE_BUILD,
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/60 p-4"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !occupe) onAnnuler();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mise-a-jour-titre"
        className="my-auto flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-950 dark:text-brand-300">
            <InfoIcon className="size-6" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="mise-a-jour-titre" className="text-lg font-semibold text-gray-900 dark:text-white">
              Mise à jour de RHConnect Lite
            </h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              Vérifiez les informations ci-dessous avant de lancer la mise à jour. Celle-ci
              ne démarre qu&apos;après votre validation.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700 sm:grid-cols-2">
          <div>
            <span className="block text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
              Version installée
            </span>
            <span className="mt-0.5 block font-semibold text-gray-900 dark:text-white">
              {VERSION_AFFICHEE}
            </span>
          </div>
          <div>
            <span className="block text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
              Version proposée
            </span>
            {chargementInfos ? (
              <span className="mt-0.5 block text-gray-500 dark:text-gray-400">Recherche…</span>
            ) : distante ? (
              <span className="mt-0.5 block font-semibold text-indigo-700 dark:text-indigo-300">
                v{distante.version}
                {distante.buildDate ? ` · ${distante.buildDate}` : ""}
              </span>
            ) : (
              <span className="mt-0.5 block text-amber-700 dark:text-amber-300">Non déterminée</span>
            )}
          </div>
        </div>

        {dejaAJour && !chargementInfos && (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Ce poste dispose déjà de la dernière version publiée. Vous pouvez tout de même
            valider pour vérifier l&apos;installation.
          </p>
        )}
        {!distante && !chargementInfos && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Impossible de joindre le serveur pour lire la fiche de la nouvelle version (vous
            êtes peut-être hors connexion). Une mise à jour déjà téléchargée sur ce poste peut
            encore être installée.
          </p>
        )}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
            Informations sur ce qui a été mis à jour
          </h3>
          <div className="mt-2 space-y-4">
            {groupesNotes.map(groupe => (
              <div
                key={groupe.version}
                className="rounded-xl bg-gray-50 p-3.5 dark:bg-gray-800/60"
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
                  Version v{groupe.version}
                </p>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-gray-700 dark:text-gray-200">
                  {groupe.notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
          Pendant l&apos;installation, la page se recharge automatiquement une fois la nouvelle
          version activée.
        </p>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            ref={boutonAnnuler}
            type="button"
            onClick={onAnnuler}
            disabled={occupe}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => void onValider()}
            disabled={occupe || chargementInfos}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {occupe ? "Mise à jour…" : "Valider la mise à jour"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
