import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircleIcon, CloseLineIcon, ErrorIcon, InfoIcon } from "../../icons";
import {
  ToastContext,
  type ToastOptions,
  type ToastType,
  type ToastValeur,
} from "../../context/toast";

interface Toast {
  id: number;
  type: ToastType;
  texte: string;
  options?: ToastOptions;
}

const DUREE = 5_000;
const MAX_TOASTS = 4;

const STYLES: Record<ToastType, { cadre: string; icone: string; libelle: string }> = {
  succes: {
    cadre:
      "border border-gray-200 bg-success-50 text-success-900 dark:border-gray-700 dark:bg-success-950 dark:text-success-100",
    icone: "bg-success-100 text-success-700 dark:bg-success-900 dark:text-success-200",
    libelle: "Succès",
  },
  attention: {
    cadre:
      "border border-gray-200 bg-orange-50 text-orange-900 dark:border-gray-700 dark:bg-orange-950 dark:text-orange-100",
    icone: "bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-200",
    libelle: "Attention",
  },
  erreur: {
    cadre:
      "border border-gray-200 bg-error-50 text-error-900 dark:border-gray-700 dark:bg-error-950 dark:text-error-100",
    icone: "bg-error-100 text-error-700 dark:bg-error-900 dark:text-error-200",
    libelle: "Erreur",
  },
};

/** Toasts empilés en haut à droite, avec entrée animée depuis la droite. */
export default function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const compteur = useRef(0);
  const minuteurs = useRef<number[]>([]);

  useEffect(() => {
    const timers = minuteurs.current;
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, []);

  const retirer = useCallback((id: number) => {
    setToasts(etat => etat.filter(toast => toast.id !== id));
  }, []);

  const afficher = useCallback(
    (type: ToastType, texte: string, options?: ToastOptions) => {
      const message = texte.trim();
      if (!message) return;
      const id = ++compteur.current;
      setToasts(etat => [...etat.slice(-(MAX_TOASTS - 1)), { id, type, texte: message, options }]);
      const duree = options?.duree ?? DUREE;
      minuteurs.current.push(window.setTimeout(() => retirer(id), duree));
    },
    [retirer],
  );

  const valeur = useMemo<ToastValeur>(
    () => ({
      afficher,
      succes: (texte, options) => afficher("succes", texte, options),
      attention: (texte, options) => afficher("attention", texte, options),
      erreur: (texte, options) => afficher("erreur", texte, options),
    }),
    [afficher],
  );

  return (
    <ToastContext.Provider value={valeur}>
      {children}
      {createPortal(
        <div
          className="pointer-events-none fixed right-4 top-4 z-[130] flex w-[min(92vw,380px)] flex-col gap-3"
          role="region"
          aria-label="Messages de l'application"
        >
          {toasts.map(toast => {
            const style = STYLES[toast.type];
            const Icone =
              toast.type === "succes" ? CheckCircleIcon : toast.type === "erreur" ? ErrorIcon : InfoIcon;
            return (
              <div
                key={toast.id}
                role={toast.type === "erreur" ? "alert" : "status"}
                className={`rhcl-toast-entree pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 shadow-xl ${style.cadre}`}
              >
                <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${style.icone}`}>
                  <Icone className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wide">{style.libelle}</p>
                  <p className="mt-0.5 break-words text-sm">{toast.texte}</p>
                  {toast.options?.action && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.options?.action?.onClick();
                        retirer(toast.id);
                      }}
                      className="mt-2 rounded-lg bg-white/80 px-3 py-1.5 text-xs font-semibold underline underline-offset-2 hover:bg-white dark:bg-black/20 dark:hover:bg-black/40"
                    >
                      {toast.options.action.libelle}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => retirer(toast.id)}
                  aria-label="Fermer le message"
                  className="rounded p-1 opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <CloseLineIcon className="size-4" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
