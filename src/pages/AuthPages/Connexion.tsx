import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useSession } from "../../context/SessionContext";
import { useToast } from "../../context/toast";
import { resteVerrouille } from "../../lib/auth";
import MotDePasseInput from "../../components/common/MotDePasseInput";

/** Connexion locale : seul le compte Admin possède un mot de passe. */
export default function Connexion() {
  const { utilisateur, connecter } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [occupe, setOccupe] = useState(false);
  const [minutes, setMinutes] = useState(resteVerrouille());
  const verrouSignale = useRef(false);

  useEffect(() => {
    const intervalle = window.setInterval(() => setMinutes(resteVerrouille()), 15_000);
    return () => window.clearInterval(intervalle);
  }, []);

  useEffect(() => {
    if (minutes === 0) {
      verrouSignale.current = false;
      return;
    }
    if (!verrouSignale.current) {
      verrouSignale.current = true;
      toast.attention(`Compte verrouillé. Réessayez dans ${minutes} minute(s).`);
    }
  }, [minutes, toast]);

  if (utilisateur) {
    return <Navigate to={utilisateur.role === "admin" ? "/employes" : "/pointage"} replace />;
  }

  const soumettre = async (evenement: React.FormEvent) => {
    evenement.preventDefault();
    setOccupe(true);
    try {
      const resultat = await connecter(email, password);
      if (!resultat.ok) {
        toast.erreur(resultat.message);
        setMinutes(resteVerrouille());
        return;
      }
      toast.succes(resultat.message);
      navigate(resultat.utilisateur?.role === "employe" ? "/pointage" : "/employes", { replace: true });
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 p-5 dark:bg-gray-950">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm dark:bg-gray-900">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Connexion</h1>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          Seul le compte Admin de ce poste se connecte ici. Les employés pointent
          avec leur badge et leur code d'activation.
        </p>

        <form onSubmit={soumettre} className="mt-6 space-y-5">
          <label className="block">
            <span className="text-sm font-medium text-gray-700 dark:text-gray-200">E-mail</span>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={evenement => setEmail(evenement.target.value)}
              className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <div className="block">
            <span className="text-sm font-medium text-gray-700 dark:text-gray-200">Mot de passe</span>
            <MotDePasseInput
              required
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
              className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={occupe || minutes > 0}
            className="w-full rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {occupe ? "Connexion…" : "Se connecter"}
          </button>
        </form>

        <p className="mt-5 text-xs text-gray-500 dark:text-gray-400">
          Après cinq échecs, la connexion est verrouillée pendant 15 minutes.
          Le mot de passe employé n'existe pas : le badge et le code remis en main propre suffisent.
        </p>
      </div>
    </div>
  );
}
