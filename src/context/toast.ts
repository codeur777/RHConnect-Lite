import { createContext, useContext } from "react";

/** Vert = succès, orange = attention, rouge = erreur. */
export type ToastType = "succes" | "attention" | "erreur";

export interface ToastAction {
  libelle: string;
  onClick: () => void;
}

export interface ToastOptions {
  /** Bouton d'action proposé dans le toast (ex. : terminer un enrôlement). */
  action?: ToastAction;
  /** Durée de vie en ms (5 s par défaut). */
  duree?: number;
}

export interface ToastValeur {
  afficher: (type: ToastType, texte: string, options?: ToastOptions) => void;
  succes: (texte: string, options?: ToastOptions) => void;
  attention: (texte: string, options?: ToastOptions) => void;
  erreur: (texte: string, options?: ToastOptions) => void;
}

export const ToastContext = createContext<ToastValeur | null>(null);

/** Accès aux notifications éphémères (aucun message figé dans les pages). */
export function useToast(): ToastValeur {
  const contexte = useContext(ToastContext);
  if (!contexte) throw new Error("ToastProvider est absent de l'arbre React.");
  return contexte;
}
