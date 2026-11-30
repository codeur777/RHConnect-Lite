import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertHexaIcon, InfoIcon } from "../../icons";

interface Props {
  ouvert: boolean;
  titre: string;
  message: string;
  confirmation?: string;
  annulation?: string;
  ton?: "danger" | "neutre";
  onConfirmer: () => void | Promise<void>;
  onAnnuler: () => void;
}

/** Modal de confirmation accessible : portail body, Échap, focus et clic hors cadre. */
export default function ConfirmDialog({
  ouvert,
  titre,
  message,
  confirmation = "Confirmer",
  annulation = "Annuler",
  ton = "danger",
  onConfirmer,
  onAnnuler,
}: Props) {
  const [traitement, setTraitement] = useState(false);
  const boutonAnnuler = useRef<HTMLButtonElement>(null);
  const annulerRef = useRef(onAnnuler);
  annulerRef.current = onAnnuler;

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !traitement) annulerRef.current();
    };
    document.addEventListener("keydown", gererTouche);
    boutonAnnuler.current?.focus();
    return () => document.removeEventListener("keydown", gererTouche);
  }, [ouvert, traitement]);

  if (!ouvert) return null;

  const confirmer = async () => {
    setTraitement(true);
    try {
      await onConfirmer();
    } finally {
      setTraitement(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !traitement) onAnnuler();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmation-titre"
        aria-describedby="confirmation-message"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start gap-4">
          <span
            className={`flex size-11 shrink-0 items-center justify-center rounded-full ${
              ton === "danger"
                ? "bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300"
                : "bg-brand-50 text-brand-600 dark:bg-brand-950 dark:text-brand-300"
            }`}
          >
            {ton === "danger" ? (
              <AlertHexaIcon className="size-6" aria-hidden="true" />
            ) : (
              <InfoIcon className="size-6" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0">
            <h2 id="confirmation-titre" className="text-lg font-semibold text-gray-900 dark:text-white">
              {titre}
            </h2>
            <p id="confirmation-message" className="mt-2 text-sm text-gray-600 dark:text-gray-300">
              {message}
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button
            ref={boutonAnnuler}
            type="button"
            onClick={onAnnuler}
            disabled={traitement}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            {annulation}
          </button>
          <button
            type="button"
            onClick={confirmer}
            disabled={traitement}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${
              ton === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-brand-600 hover:bg-brand-700"
            }`}
          >
            {traitement ? "Traitement…" : confirmation}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
