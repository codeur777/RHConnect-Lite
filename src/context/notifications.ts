/** État partagé des notifications entre l'en-tête et la page d'administration. */

import { createContext, useContext } from "react";
import type { RetardNotification } from "../lib/notifications";

export interface EtatNotifications {
  /** Nombre exact de notifications non lues, lu directement dans la base locale. */
  nonLues: number;
  /** Les trois dernières notifications, toutes lectures confondues. */
  dernieres: RetardNotification[];
  /** Relecture immédiate de la base (après action ou retour dans l'onglet). */
  actualiser: () => Promise<void>;
}

export const NotificationsContext = createContext<EtatNotifications | null>(null);

export function useNotifications(): EtatNotifications {
  const valeur = useContext(NotificationsContext);
  if (!valeur) {
    throw new Error("useNotifications doit être utilisé à l'intérieur de NotificationsProvider.");
  }
  return valeur;
}
