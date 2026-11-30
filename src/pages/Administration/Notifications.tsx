import { useCallback, useEffect, useState } from "react";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import { useNotifications } from "../../context/notifications";
import { useToast } from "../../context/toast";
import { AlertIcon, BellIcon, TrashBinIcon } from "../../icons";
import {
  listerNotifications,
  marquerNotificationLue,
  marquerToutesLues,
  supprimerNotification,
  viderNotifications,
  type RetardNotification,
} from "../../lib/notifications";

function dateFr(valeur: string): string {
  const date = new Date(valeur);
  return Number.isNaN(date.getTime()) ? valeur : date.toLocaleString("fr-FR");
}

/** Page Admin : retards réels, marqués comme lus, supprimés ou vidés. */
export default function Notifications() {
  const toast = useToast();
  const { actualiser } = useNotifications();
  const [notifications, setNotifications] = useState<RetardNotification[]>([]);
  const [chargement, setChargement] = useState(true);
  const [occupe, setOccupe] = useState(false);
  const [aSupprimer, setASupprimer] = useState<RetardNotification | null>(null);
  const [viderDemande, setViderDemande] = useState(false);

  const recharger = useCallback(async () => {
    setNotifications(await listerNotifications());
  }, []);

  useEffect(() => {
    recharger()
      .catch(erreur => toast.erreur(erreur instanceof Error ? erreur.message : String(erreur)))
      .finally(() => setChargement(false));
  }, [recharger, toast]);

  async function executer(action: () => Promise<unknown>, message: string) {
    setOccupe(true);
    try {
      await action();
      await Promise.all([recharger(), actualiser()]);
      toast.succes(message);
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  }

  const nonLues = notifications.filter(notification => !notification.lu).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Notifications</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Retards constatés sur les arrivées enregistrées sur ce poste. Aucune notification de démonstration.
          </p>
          <p className="mt-1 text-sm font-medium text-gray-700 dark:text-gray-200">
            {notifications.length} notification(s) · {nonLues} non lue(s)
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={occupe || !nonLues}
            onClick={() =>
              executer(marquerToutesLues, `${nonLues} notification(s) marquée(s) comme lue(s).`)
            }
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
          >
            Tout marquer comme lu
          </button>
          <button
            type="button"
            disabled={occupe || !notifications.length}
            onClick={() => setViderDemande(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-red-300 px-4 py-2 text-sm text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950 disabled:opacity-50"
          >
            <TrashBinIcon className="size-4" aria-hidden="true" />
            Vider les notifications
          </button>
        </div>
      </header>

      <section className="space-y-3">
        {chargement && (
          <p className="rounded-2xl bg-white p-6 text-sm text-gray-500 dark:bg-gray-900">
            Lecture des notifications…
          </p>
        )}

        {!chargement && !notifications.length && (
          <div className="rounded-2xl bg-white p-10 text-center dark:bg-gray-900">
            <BellIcon className="mx-auto size-8 text-gray-400" aria-hidden="true" />
            <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
              Aucune notification de retard enregistrée.
            </p>
          </div>
        )}

        {notifications.map(notification => (
          <article
            key={notification.id}
            className={`rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900 ${
              notification.lu ? "opacity-70" : ""
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-300">
                  <AlertIcon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-semibold text-gray-900 dark:text-white">{notification.titre}</h2>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{notification.detail}</p>
                  <p className="mt-1 text-xs text-gray-400">
                    {dateFr(notification.horodatage)} · {notification.lu ? "lue" : "non lue"}
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                {!notification.lu && (
                  <button
                    type="button"
                    disabled={occupe}
                    onClick={() =>
                      executer(
                        () => marquerNotificationLue(notification.id),
                        "Notification marquée comme lue.",
                      )
                    }
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
                  >
                    Marquer comme lu
                  </button>
                )}
                <button
                  type="button"
                  disabled={occupe}
                  onClick={() => setASupprimer(notification)}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-300 px-3 py-2 text-sm text-red-600 dark:border-red-800 dark:text-red-300 disabled:opacity-50"
                >
                  <TrashBinIcon className="size-4" aria-hidden="true" />
                  Supprimer
                </button>
              </div>
            </div>
          </article>
        ))}
      </section>

      <ConfirmDialog
        ouvert={!!aSupprimer}
        titre="Supprimer cette notification ?"
        message={`« ${aSupprimer?.titre || ""} » sera retirée définitivement.`}
        confirmation="Supprimer"
        onConfirmer={async () => {
          const cible = aSupprimer;
          setASupprimer(null);
          if (cible) await executer(() => supprimerNotification(cible.id), "Notification supprimée.");
        }}
        onAnnuler={() => setASupprimer(null)}
      />

      <ConfirmDialog
        ouvert={viderDemande}
        titre="Vider toutes les notifications ?"
        message="Toutes les notifications de retard seront supprimées. Les pointages restent conservés."
        confirmation="Tout vider"
        onConfirmer={async () => {
          setViderDemande(false);
          await executer(viderNotifications, "Toutes les notifications ont été vidées.");
        }}
        onAnnuler={() => setViderDemande(false)}
      />
    </div>
  );
}
