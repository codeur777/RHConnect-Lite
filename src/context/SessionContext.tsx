import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  chargerUtilisateur,
  connecter,
  effacerSession,
  lireIdSession,
  type ResultatConnexion,
  type UtilisateurSession,
} from "../lib/auth";

interface SessionValeur {
  utilisateur: UtilisateurSession | null;
  pret: boolean;
  connecter: (email: string, password: string) => Promise<ResultatConnexion>;
  deconnecter: () => void;
  actualiser: () => Promise<void>;
}

const SessionContext = createContext<SessionValeur | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [utilisateur, setUtilisateur] = useState<UtilisateurSession | null>(null);
  const [pret, setPret] = useState(false);

  const actualiser = useCallback(async () => {
    const id = lireIdSession();
    setUtilisateur(id ? await chargerUtilisateur(id) : null);
    setPret(true);
  }, []);

  useEffect(() => {
    actualiser().catch(() => setPret(true));
  }, [actualiser]);

  const seConnecter = useCallback(
    async (email: string, password: string) => {
      const resultat = await connecter(email, password);
      if (resultat.ok) setUtilisateur(resultat.utilisateur ?? null);
      return resultat;
    },
    [],
  );

  const deconnecter = useCallback(() => {
    effacerSession();
    setUtilisateur(null);
  }, []);

  const valeur = useMemo<SessionValeur>(
    () => ({ utilisateur, pret, connecter: seConnecter, deconnecter, actualiser }),
    [utilisateur, pret, seConnecter, deconnecter, actualiser],
  );

  return <SessionContext.Provider value={valeur}>{children}</SessionContext.Provider>;
}

// Le hook est volontairement colocalisé avec son provider (motif des autres contextes).
// eslint-disable-next-line react-refresh/only-export-components
export function useSession(): SessionValeur {
  const contexte = useContext(SessionContext);
  if (!contexte) throw new Error("SessionProvider est absent.");
  return contexte;
}
