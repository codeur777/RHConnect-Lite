/**
 * État de la file de synchronisation, partagé par toute l'application.
 *
 * - compte les pointages encore présents dans SQLite local (`sync_queue`) ;
 * - suit l'état du réseau (`online` / `offline`) ;
 * - prévient avant la fermeture de l'onglet ou de la PWA si des pointages ne
 *   sont pas encore écrits dans le Google Sheet.
 *
 * Aucun appel réseau : la lecture est strictement locale.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { etatFileLocale } from "../lib/sync";

export interface FileValeur {
  /** Faux quand le navigateur ne détecte plus aucune interface réseau. */
  enLigne: boolean;
  /** Pointages présents dans SQLite et pas encore confirmés par le Sheet. */
  enAttente: number;
  /** Sous-ensemble des pointages en attente dont la dernière tentative a échoué. */
  enErreur: number;
  /** Relit la file locale et met à jour les consommateurs. */
  rafraichir: () => Promise<void>;
}

const FileContext = createContext<FileValeur | null>(null);

/** Relecture régulière de la file (requête SQLite locale, très bon marché). */
const INTERVALLE_MS = 20_000;

export function FileProvider({ children }: { children: React.ReactNode }) {
  const [enLigne, setEnLigne] = useState(() => navigator.onLine);
  const [file, setFile] = useState({ enAttente: 0, enErreur: 0 });
  const monte = useRef(true);

  const rafraichir = useCallback(async () => {
    try {
      const etat = await etatFileLocale();
      if (!monte.current) return;
      setFile({ enAttente: etat.en_attente, enErreur: etat.en_erreur });
    } catch {
      /* Base encore en cours d'ouverture : on garde la dernière valeur connue. */
    }
  }, []);

  useEffect(() => {
    monte.current = true;
    return () => {
      monte.current = false;
    };
  }, []);

  useEffect(() => {
    rafraichir().catch(() => undefined);

    const intervalle = window.setInterval(() => {
      if (document.visibilityState === "visible") rafraichir().catch(() => undefined);
    }, INTERVALLE_MS);

    const auChangementReseau = () => {
      setEnLigne(navigator.onLine);
      rafraichir().catch(() => undefined);
    };
    const auReveil = () => {
      if (document.visibilityState === "visible") rafraichir().catch(() => undefined);
    };

    window.addEventListener("online", auChangementReseau);
    window.addEventListener("offline", auChangementReseau);
    window.addEventListener("focus", auReveil);
    /* Émis par `synchroniserMaintenant` après chaque tentative, réussie ou non. */
    window.addEventListener("rhcl:file-change", auReveil);
    document.addEventListener("visibilitychange", auReveil);

    return () => {
      window.clearInterval(intervalle);
      window.removeEventListener("online", auChangementReseau);
      window.removeEventListener("offline", auChangementReseau);
      window.removeEventListener("focus", auReveil);
      window.removeEventListener("rhcl:file-change", auReveil);
      document.removeEventListener("visibilitychange", auReveil);
    };
  }, [rafraichir]);

  /* Avertissement navigateur : les pointages non synchronisés ne sont que dans
     SQLite local. Le texte du dialogue est imposé par le navigateur. */
  useEffect(() => {
    if (file.enAttente === 0) return;
    const prevenir = (evenement: BeforeUnloadEvent) => {
      evenement.preventDefault();
      evenement.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", prevenir);
    return () => window.removeEventListener("beforeunload", prevenir);
  }, [file.enAttente]);

  const valeur = useMemo<FileValeur>(
    () => ({ enLigne, enAttente: file.enAttente, enErreur: file.enErreur, rafraichir }),
    [enLigne, file, rafraichir],
  );

  return <FileContext.Provider value={valeur}>{children}</FileContext.Provider>;
}

// Le hook est volontairement colocalisé avec son provider (motif des autres contextes).
// eslint-disable-next-line react-refresh/only-export-components
export function useFile(): FileValeur {
  const contexte = useContext(FileContext);
  if (!contexte) throw new Error("FileProvider est absent.");
  return contexte;
}
