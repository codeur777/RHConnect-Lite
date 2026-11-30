import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { AlertIcon, BellIcon } from "../../icons";
import { useSession } from "../../context/SessionContext";
import { useToast } from "../../context/toast";
import { listerNotifications, type RetardNotification } from "../../lib/notifications";
import { Dropdown } from "../ui/dropdown/Dropdown";

/** Notifications réelles : une entrée par arrivée enregistrée en retard. */
export default function NotificationDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [retards, setRetards] = useState<RetardNotification[]>([]);
  const [chargement, setChargement] = useState(false);
  const { utilisateur } = useSession();
  const toast = useToast();

  const actualiser = useCallback(async () => {
    setChargement(true);
    try {
      setRetards(await listerNotifications());
    } catch (e) {
      toast.erreur(e instanceof Error ? e.message : String(e));
    } finally {
      setChargement(false);
    }
  }, [toast]);

  useEffect(() => {
    actualiser().catch(() => undefined);
  }, [actualiser]);

  useEffect(() => {
    if (!isOpen) return;
    const intervalle = window.setInterval(() => actualiser().catch(() => undefined), 60_000);
    return () => window.clearInterval(intervalle);
  }, [isOpen, actualiser]);

  const fermer = () => setIsOpen(false);
  const cible = utilisateur?.role === "admin" ? "/notifications" : "/pointage";
  const nonLues = retards.filter(retard => !retard.lu).length;

  return (
    <div className="relative">
      <button
        type="button"
        className="relative flex size-11 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 dark:hover:bg-gray-800"
        onClick={() => setIsOpen(ouvert => !ouvert)}
        aria-label={`Notifications de retard (${nonLues} non lues)`}
        aria-expanded={isOpen}
      >
        {nonLues > 0 && (
          <span className="absolute right-0 top-0 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
            {nonLues}
          </span>
        )}
        <BellIcon className="size-5" aria-hidden="true" />
      </button>

      <Dropdown
        isOpen={isOpen}
        onClose={fermer}
        className="flex max-h-[480px] w-[350px] flex-col rounded-2xl border border-gray-200 bg-white p-3 shadow-theme-lg dark:border-gray-800 dark:bg-gray-dark sm:w-[361px]"
      >
        <div className="flex items-center justify-between border-b border-gray-100 pb-3 dark:border-gray-700">
          <h5 className="text-base font-semibold text-gray-800 dark:text-gray-200">
            Notifications de retard
          </h5>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Fermer les notifications"
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <svg className="fill-current" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5.3 4.3a1 1 0 0 0-1.4 1.4L8.6 10 3.9 14.7a1 1 0 1 0 1.4 1.4L10 11.4l4.7 4.7a1 1 0 0 0 1.4-1.4L11.4 10l4.7-4.7a1 1 0 1 0-1.4-1.4L10 8.6 5.3 4.3Z" />
            </svg>
          </button>
        </div>

        {chargement && (
          <p className="px-2 py-6 text-center text-sm text-gray-500">Lecture des retards…</p>
        )}
        {!chargement && !retards.length && (
          <p className="px-2 py-6 text-center text-sm text-gray-500">
            Aucune notification de retard enregistrée.
          </p>
        )}
        {!chargement && retards.length > 0 && (
          <ul className="overflow-y-auto">
            {retards.map(retard => (
              <li key={retard.id} className="border-b border-gray-100 dark:border-gray-800">
                <div className="flex gap-3 px-2 py-3">
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300">
                    <AlertIcon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
                      {retard.titre} {!retard.lu && <span className="text-xs text-red-500">· non lue</span>}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{retard.detail}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <Link
          to={cible}
          onClick={fermer}
          className="mt-3 rounded-lg border border-gray-300 bg-white px-4 py-2 text-center text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          Voir toutes les notifications
        </Link>
      </Dropdown>
    </div>
  );
}
