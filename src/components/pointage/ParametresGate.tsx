import { useState } from "react";
import { useToast } from "../../context/toast";
import { verifierMotDePasse } from "../../lib/auth";
import { query } from "../../lib/db";

const CLE_TENTATIVES = "rhcl_parametres_tentatives";
const MAX_TENTATIVES = 5;
const VERROU_MS = 15 * 60_000;

interface EtatTentatives {
  count: number;
  debut: number;
}

function lireTentatives(): EtatTentatives {
  try {
    const brut = sessionStorage.getItem(CLE_TENTATIVES);
    if (!brut) return { count: 0, debut: Date.now() };
    const etat = JSON.parse(brut) as EtatTentatives;
    if (Date.now() - etat.debut > VERROU_MS) return { count: 0, debut: Date.now() };
    return etat;
  } catch {
    return { count: 0, debut: Date.now() };
  }
}

/**
 * Gate local : seuls les identifiants de l'Admin du poste ouvrent les
 * paramètres. Les identifiants validés sont transmis au callback pour créer
 * la session Admin lorsque le gate est utilisé depuis l'écran de pointage.
 */
export default function ParametresGate({
  onValide,
  onAnnuler,
}: {
  onValide: (email: string, motDePasse: string, adminId: string) => void | Promise<void>;
  onAnnuler?: () => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [occupe, setOccupe] = useState(false);

  async function soumettre(evenement: React.FormEvent) {
    evenement.preventDefault();
    const etat = lireTentatives();
    const minutes = etat.count >= MAX_TENTATIVES
      ? Math.max(1, Math.ceil((etat.debut + VERROU_MS - Date.now()) / 60_000))
      : 0;
    if (minutes > 0) {
      toast.attention(`Paramètres verrouillés : réessayez dans ${minutes} minute(s).`);
      return;
    }

    setOccupe(true);
    try {
      const admins = await query<{ id: string; pass_hash: string; sel: string }>(
        "SELECT id, pass_hash, sel FROM utilisateurs WHERE role = 'admin' AND actif = 1 AND lower(email) = ?",
        [email.trim().toLowerCase()],
      );
      const admin = admins[0];
      const valide = admin ? await verifierMotDePasse(motDePasse, admin.sel, admin.pass_hash) : false;
      if (!valide) {
        const suivant = { count: etat.count + 1, debut: etat.debut };
        sessionStorage.setItem(CLE_TENTATIVES, JSON.stringify(suivant));
        const restantes = Math.max(0, MAX_TENTATIVES - suivant.count);
        if (restantes === 0) toast.attention("Compte Admin verrouillé pendant 15 minutes.");
        else toast.erreur(`Identifiants Admin incorrects. ${restantes} tentative(s) restante(s).`);
        return;
      }
      sessionStorage.removeItem(CLE_TENTATIVES);
      setMotDePasse("");
      await onValide(email.trim().toLowerCase(), motDePasse, admin.id);
    } catch (erreur) {
      toast.erreur(`Vérification impossible : ${String(erreur)}`);
    } finally {
      setOccupe(false);
    }
  }

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Accès Admin</h2>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        Les paramètres du poste sont protégés par l'e-mail et le mot de passe de l'administrateur créé lors de l'installation.
      </p>
      <form onSubmit={soumettre} className="mt-5 space-y-4">
        <label className="block text-sm">
          <span className="font-medium text-gray-700 dark:text-gray-200">E-mail Admin</span>
          <input
            type="email"
            required
            value={email}
            onChange={evenement => setEmail(evenement.target.value)}
            autoComplete="username"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-gray-700 dark:text-gray-200">Mot de passe</span>
          <input
            type="password"
            required
            value={motDePasse}
            onChange={evenement => setMotDePasse(evenement.target.value)}
            autoComplete="current-password"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={occupe}
            className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {occupe ? "Vérification…" : "Ouvrir les paramètres"}
          </button>
          {onAnnuler && (
            <button
              type="button"
              onClick={onAnnuler}
              className="rounded-lg border border-gray-300 px-5 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              Retour au pointage
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
