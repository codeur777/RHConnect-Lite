import { useCallback, useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router";
import { useSession } from "../../context/SessionContext";
import { estInstalle } from "../../lib/config";
import { query } from "../../lib/db";
import { estBloque, verifierCode } from "../../lib/licence";
import { synchroniserMaintenant } from "../../lib/sync";
import EcranBlocage from "./EcranBlocage";

interface Blocage {
  bloque: boolean;
  raison?: string;
  message: string;
}

/** Attente courte pendant l'ouverture de la base locale. */
function Chargement() {
  return <div className="p-10 text-center text-sm text-gray-500">Ouverture du poste…</div>;
}

/**
 * Garde globale : poste non installé → wizard ; licence ou Sheets bloqués →
 * écran total, y compris pour la page de connexion et les paramètres.
 *
 * La licence est revalidée au lancement et toutes les heures. En cas de perte
 * réseau, `verifierCode` retombe sur le dernier cache signé valide.
 */
export function GardePoste() {
  const [charge, setCharge] = useState(true);
  const [installe, setInstalle] = useState(false);
  const [blocage, setBlocage] = useState<Blocage>({ bloque: false, message: "" });

  const verifier = useCallback(async () => {
    const estConfigure = await estInstalle();
    setInstalle(estConfigure);
    if (!estConfigure) {
      setBlocage({ bloque: false, message: "" });
      setCharge(false);
      return;
    }

    const licences = await query<{ code_client: string }>("SELECT code_client FROM licence LIMIT 1");
    const code = licences[0]?.code_client;
    if (code) {
      const resultat = await verifierCode(code, { persister: true });
      if (!resultat.ok) {
        setBlocage({ bloque: true, raison: resultat.raison, message: resultat.message });
        setCharge(false);
        return;
      }
    }

    const etat = await estBloque();
    setBlocage(etat);
    setCharge(false);

    /* On ne synchronise qu'après le contrôle : sinon un ping pourrait
       rafraîchir `derniere_connexion_sheets` avant le blocage 14 jours. */
    if (!etat.bloque) {
      synchroniserMaintenant({ declencheur: "lancement" }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    verifier().catch(erreur => {
      setBlocage({ bloque: true, raison: "erreur_init", message: String(erreur) });
      setCharge(false);
    });

    /* Révalidation + synchronisation horaires et au retour du réseau. */
    const rafraichir = () => verifier().catch(() => undefined);
    const intervalle = window.setInterval(rafraichir, 60 * 60 * 1000);
    const auRetourReseau = () => rafraichir();
    window.addEventListener("online", auRetourReseau);

    return () => {
      window.clearInterval(intervalle);
      window.removeEventListener("online", auRetourReseau);
    };
  }, [verifier]);

  if (charge) return <Chargement />;
  if (!installe) return <Navigate to="/configurer" replace />;
  if (blocage.bloque) {
    return (
      <EcranBlocage
        raison={blocage.raison}
        message={blocage.message}
        onReessayer={async () => {
          setCharge(true);
          await verifier();
        }}
      />
    );
  }
  return <Outlet />;
}

/** Garde des rôles : les droits sont relus depuis la base à chaque ouverture. */
export function RequireRole({ role }: { role?: "admin" | "employe" }) {
  const { utilisateur, pret } = useSession();

  if (!pret) return <Chargement />;
  if (!utilisateur) return <Navigate to="/connexion" replace />;
  if (role && utilisateur.role !== role) {
    return <Navigate to={utilisateur.role === "admin" ? "/employes" : "/pointage"} replace />;
  }
  return <Outlet />;
}
