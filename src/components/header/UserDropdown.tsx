import { useState } from "react";
import { Link, useNavigate } from "react-router";
import ConfirmDialog from "../common/ConfirmDialog";
import { useSession } from "../../context/SessionContext";
import { GridIcon, LockIcon, SettingsIcon, UserIcon } from "../../icons";
import { Dropdown } from "../ui/dropdown/Dropdown";

/** Compte réel de la session locale : aucun profil de démonstration. */
export default function UserDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const { utilisateur, deconnecter } = useSession();
  const navigate = useNavigate();

  const fermer = () => setIsOpen(false);
  const initiales = utilisateur
    ? `${utilisateur.prenom.charAt(0)}${utilisateur.nom.charAt(0)}`.toUpperCase()
    : "?";

  const seDeconnecter = async () => {
    setConfirmation(false);
    deconnecter();
    /* Retour à l'écran de pointage public, pas à la connexion Admin. */
    navigate("/", { replace: true });
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(ouvert => !ouvert)}
        aria-label="Compte de la session"
        aria-expanded={isOpen}
        className="flex items-center gap-2 text-gray-700 dark:text-gray-300"
      >
        <span className="flex size-11 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-200">
          {initiales}
        </span>
        <span className="hidden font-medium text-sm lg:block">
          {utilisateur ? `${utilisateur.prenom} ${utilisateur.nom}` : "Compte"}
        </span>
        <svg
          className={`stroke-gray-500 transition-transform dark:stroke-gray-400 ${isOpen ? "rotate-180" : ""}`}
          width="18"
          height="20"
          viewBox="0 0 18 20"
          fill="none"
          aria-hidden="true"
        >
          <path d="M4.3125 8.65625L9 13.3437L13.6875 8.65625" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      <Dropdown
        isOpen={isOpen}
        onClose={fermer}
        className="flex w-[260px] flex-col rounded-2xl border border-gray-200 bg-white p-3 shadow-theme-lg dark:border-gray-800 dark:bg-gray-dark"
      >
        <div className="border-b border-gray-200 pb-3 dark:border-gray-800">
          <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
            {utilisateur ? `${utilisateur.prenom} ${utilisateur.nom}` : "Aucune session"}
          </p>
          <p className="mt-0.5 break-all text-xs text-gray-500 dark:text-gray-400">
            {utilisateur?.email || "—"}
          </p>
          <p className="mt-1 text-xs font-medium text-brand-600 dark:text-brand-400">
            {utilisateur?.role === "admin" ? "Admin" : "Employé"}
          </p>
        </div>

        <ul className="flex flex-col gap-1 py-3">
          <li>
            <Link
              to="/pointage"
              onClick={fermer}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5"
            >
              <GridIcon className="size-5" aria-hidden="true" />
              Pointage
            </Link>
          </li>
          {utilisateur?.role === "admin" && (
            <li>
              <Link
                to="/parametres"
                onClick={fermer}
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5"
              >
                <SettingsIcon className="size-5" aria-hidden="true" />
                Paramètres
              </Link>
            </li>
          )}
          <li>
            <button
              type="button"
              onClick={() => setConfirmation(true)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5"
            >
              <LockIcon className="size-5" aria-hidden="true" />
              Se déconnecter
            </button>
          </li>
        </ul>
        <p className="flex items-center gap-2 border-t border-gray-200 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
          <UserIcon className="size-4" aria-hidden="true" />
          Profil chargé depuis la base locale.
        </p>
      </Dropdown>

      <ConfirmDialog
        ouvert={confirmation}
        titre="Se déconnecter ?"
        message="Vous allez quitter la session de ce poste. Les données locales restent enregistrées."
        confirmation="Se déconnecter"
        ton="neutre"
        onConfirmer={seDeconnecter}
        onAnnuler={() => setConfirmation(false)}
      />
    </div>
  );
}
