import { useState } from "react";
import { useNavigate } from "react-router";
import { CloseIcon, SettingsIcon } from "../../icons";
import { useSession } from "../../context/SessionContext";
import { useToast } from "../../context/toast";
import { ecrireIdSession } from "../../lib/auth";
import ParametresGate from "../pointage/ParametresGate";

/**
 * Cinquième bouton de l'écran d'accueil : ouvre l'administration uniquement
 * après vérification de l'e-mail et du mot de passe de l'Admin du poste.
 */
export default function AccesAdministration() {
  const { actualiser } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [ouvert, setOuvert] = useState(false);

  /** Les identifiants ont déjà été vérifiés par le gate : on ouvre la session Admin. */
  async function valider(_email: string, _motDePasse: string, adminId: string) {
    ecrireIdSession(adminId);
    await actualiser();
    setOuvert(false);
    toast.succes("Accès administration ouvert.");
    navigate("/dashboard");
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className="inline-flex items-center gap-2 rounded-full border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
      >
        <SettingsIcon className="size-4" aria-hidden="true" />
        Paramètres / Administration
      </button>

      {ouvert && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Accès à l'administration"
        >
          <div className="relative w-full max-w-lg rounded-2xl bg-white shadow-xl dark:bg-gray-900">
            <button
              type="button"
              onClick={() => setOuvert(false)}
              aria-label="Fermer"
              className="absolute right-3 top-3 rounded-full p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <CloseIcon className="size-4" aria-hidden="true" />
            </button>
            <ParametresGate onValide={valider} onAnnuler={() => setOuvert(false)} />
          </div>
        </div>
      )}
    </>
  );
}
