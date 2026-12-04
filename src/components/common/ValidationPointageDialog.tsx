import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertIcon, CheckCircleIcon, CloseLineIcon, TrashBinIcon } from "../../icons";
import type { Pointage } from "../../lib/employes";
import { traiterPointageAValider, type ActionValidation } from "../../lib/validation";

interface Props {
  pointage: Pointage | null;
  onFermer: () => void;
  /** Appelé après une décision réussie (rafraîchit la liste et affiche le message). */
  onTermine: (message: string) => void;
}

function dateFr(valeur: string | null): string {
  if (!valeur) return "—";
  const date = new Date(valeur);
  return Number.isNaN(date.getTime()) ? valeur : date.toLocaleString("fr-FR");
}

/**
 * Comparaison Admin des deux photos d'un pointage badge :
 * photo de référence de l'employé et capture faite lors du passage.
 */
export default function ValidationPointageDialog({ pointage, onFermer, onTermine }: Props) {
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState("");
  const [confirmationRejet, setConfirmationRejet] = useState(false);

  useEffect(() => {
    if (!pointage) return;
    setOccupe(false);
    setErreur("");
    setConfirmationRejet(false);
  }, [pointage]);

  useEffect(() => {
    if (!pointage) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    return () => document.removeEventListener("keydown", gererTouche);
  }, [pointage, occupe, onFermer]);

  if (!pointage) return null;

  const synchronise = pointage.statut_sync === "sync";
  const referenceAbsente = !pointage.photo_employe;

  const decider = async (action: ActionValidation) => {
    if (!synchronise || occupe) return;
    setOccupe(true);
    setErreur("");
    try {
      const resultat = await traiterPointageAValider(pointage, action);
      if (!resultat.ok) {
        setErreur(resultat.message);
        return;
      }
      onTermine(resultat.message);
      onFermer();
    } catch (probleme) {
      setErreur(probleme instanceof Error ? probleme.message : String(probleme));
    } finally {
      setOccupe(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[92] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !occupe) onFermer();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="validation-pointage-titre"
        className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="validation-pointage-titre"
              className="text-xl font-semibold text-gray-900 dark:text-white"
            >
              Vérifier le pointage badge
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {pointage.prenom} {pointage.nom}
              {pointage.matricule ? ` · ${pointage.matricule}` : ""} · {pointage.type} ·{" "}
              {dateFr(pointage.detected_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            disabled={occupe}
            aria-label="Fermer la validation"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        {!synchronise && (
          <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            Ce pointage n'est pas encore synchronisé avec le Google Sheet. Attendez la
            synchronisation avant de le valider ou de le rejeter.
          </p>
        )}

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <figure className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
            <figcaption className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">
              Photo de référence de l'employé
            </figcaption>
            {pointage.photo_employe ? (
              <img
                src={pointage.photo_employe}
                alt={`Photo de référence de ${pointage.prenom} ${pointage.nom}`}
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <p className="flex aspect-[4/3] items-center justify-center px-4 text-center text-sm text-amber-700 dark:text-amber-300">
                Aucune photo de référence : ajoutez-la depuis la liste des employés.
              </p>
            )}
          </figure>

          <figure className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
            <figcaption className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">
              Capture au moment du pointage
            </figcaption>
            {pointage.photo_capture ? (
              <img
                src={pointage.photo_capture}
                alt="Capture du pointage badge"
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <p className="flex aspect-[4/3] items-center justify-center px-4 text-center text-sm text-red-700 dark:text-red-300">
                Capture absente : ce pointage ne peut pas être validé.
              </p>
            )}
          </figure>
        </div>

        <p className="mt-4 flex items-start gap-2 rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          <AlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Comparez les visages. Valider normalise la ligne du Sheet, l'ajoute à la Synthèse et
          supprime la capture locale. Rejeter supprime la ligne du Sheet et le pointage.
        </p>

        {erreur && (
          <p className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
            {erreur}
          </p>
        )}

        {confirmationRejet ? (
          <div className="mt-5 rounded-xl border border-red-300 bg-red-50 p-4 dark:border-red-800 dark:bg-red-950">
            <p className="text-sm font-medium text-red-900 dark:text-red-100">
              Confirmer le rejet ? La ligne du Google Sheet et le pointage local seront
              définitivement supprimés.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void decider("rejeter")}
                disabled={occupe || !synchronise}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <TrashBinIcon className="size-4" aria-hidden="true" />
                {occupe ? "Suppression…" : "Oui, rejeter et supprimer"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmationRejet(false)}
                disabled={occupe}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-white disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Annuler le rejet
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void decider("valider")}
              disabled={occupe || !synchronise || !pointage.photo_capture || referenceAbsente}
              title={
                referenceAbsente
                  ? "Ajoutez d'abord la photo de référence de l'employé depuis la liste des employés."
                  : !pointage.photo_capture
                    ? "Capture absente : validation impossible."
                    : !synchronise
                      ? "Attendez la synchronisation avec le Google Sheet."
                      : undefined
              }
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircleIcon className="size-4" aria-hidden="true" />
              {occupe ? "Traitement…" : "Valider le pointage"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmationRejet(true)}
              disabled={occupe || !synchronise}
              title={!synchronise ? "Attendez la synchronisation avec le Google Sheet." : undefined}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TrashBinIcon className="size-4" aria-hidden="true" />
              Rejeter
            </button>
            <button
              type="button"
              onClick={onFermer}
              disabled={occupe}
              className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm text-gray-500 disabled:opacity-40 dark:border-gray-700 dark:text-gray-400"
            >
              Fermer
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
