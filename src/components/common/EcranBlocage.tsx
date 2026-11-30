import { useState } from "react";
import { LockIcon } from "../../icons";

interface Props {
  raison?: string;
  message: string;
  onReessayer: () => Promise<void>;
}

/** Écran total : aucun bouton de paramétrage n'est accessible. */
export default function EcranBlocage({ raison, message, onReessayer }: Props) {
  const [verification, setVerification] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 p-6 dark:bg-gray-950">
      <div className="w-full max-w-lg rounded-2xl bg-white p-8 text-center shadow-xl dark:bg-gray-900">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300">
          <LockIcon className="size-8" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          Application bloquée
        </h1>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">{message}</p>
        {raison && (
          <p className="mt-2 text-xs font-mono text-gray-400">Motif : {raison}</p>
        )}
        <p className="mt-6 text-xs text-gray-500 dark:text-gray-400">
          Contactez l'administrateur de la plateforme. Aucun paramètre n'est accessible
          tant que le blocage n'est pas levé.
        </p>
        <button
          type="button"
          onClick={async () => {
            setVerification(true);
            await onReessayer();
            setVerification(false);
          }}
          disabled={verification}
          className="mt-6 rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {verification ? "Vérification…" : "Réessayer la vérification"}
        </button>
      </div>
    </div>
  );
}
