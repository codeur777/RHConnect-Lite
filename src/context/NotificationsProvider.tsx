import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { RetardNotification } from "../lib/notifications";
import {
  compterNotificationsNonLues,
  EVENEMENT_NOTIFICATIONS,
  listerDernieresNotifications,
} from "../lib/notifications";
import { NotificationsContext } from "./notifications";

/**
 * Une seule source de vérité pour la cloche et la page Notifications : le
 * compteur vient de la base locale, pas d'une liste mise en cache dans un
 * composant. Toute écriture dans la base émet un événement ; le badge se met
 * donc à jour immédiatement quand une notification devient lue, est créée ou
 * supprimée, y compris depuis une autre page.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [nonLues, setNonLues] = useState(0);
  const [dernieres, setDernieres] = useState<RetardNotification[]>([]);

  const actualiser = useCallback(async () => {
    const [nombre, liste] = await Promise.all([
      compterNotificationsNonLues(),
      listerDernieresNotifications(3),
    ]);
    setNonLues(nombre);
    setDernieres(liste);
  }, []);

  useEffect(() => {
    actualiser().catch(() => undefined);

    const reagir = () => {
      actualiser().catch(() => undefined);
    };
    window.addEventListener(EVENEMENT_NOTIFICATIONS, reagir);
    window.addEventListener("focus", reagir);
    /* File de sécurité : couvre un retour d'onglet sans événement (PWA reprise). */
    const intervalle = window.setInterval(reagir, 30_000);

    return () => {
      window.removeEventListener(EVENEMENT_NOTIFICATIONS, reagir);
      window.removeEventListener("focus", reagir);
      window.clearInterval(intervalle);
    };
  }, [actualiser]);

  const valeur = useMemo(
    () => ({ nonLues, dernieres, actualiser }),
    [nonLues, dernieres, actualiser],
  );

  return <NotificationsContext.Provider value={valeur}>{children}</NotificationsContext.Provider>;
}
