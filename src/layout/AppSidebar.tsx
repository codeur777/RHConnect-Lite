import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import ConfirmDialog from "../components/common/ConfirmDialog";
import {
  BellIcon,
  BoxCubeIcon,
  GridIcon,
  HorizontaLDots,
  InfoIcon,
  ListIcon,
  LockIcon,
  PieChartIcon,
  SettingsIcon,
  UserCircleIcon,
} from "../icons";
import { useSession } from "../context/SessionContext";
import { useSidebar } from "../context/SidebarContext";

type NavItem = { name: string; path: string; icon: ReactNode };

const ITEMS_ADMIN: NavItem[] = [
  { name: "Tableau de bord", path: "/dashboard", icon: <PieChartIcon /> },
  { name: "Pointage", path: "/pointage", icon: <GridIcon /> },
  { name: "Ajouter un employé", path: "/employes", icon: <UserCircleIcon /> },
  { name: "Liste des employés", path: "/employes/liste", icon: <ListIcon /> },
  { name: "Paramètres", path: "/parametres", icon: <SettingsIcon /> },
  { name: "Créer un poste", path: "/postes", icon: <BoxCubeIcon /> },
  { name: "Liste des postes", path: "/postes/liste", icon: <ListIcon /> },
  { name: "Pointages", path: "/pointages", icon: <ListIcon /> },
  { name: "Notifications", path: "/notifications", icon: <BellIcon /> },
  { name: "Diagnostic", path: "/diagnostic", icon: <InfoIcon /> },
];

const ITEMS_EMPLOYE: NavItem[] = [{ name: "Pointage", path: "/pointage", icon: <GridIcon /> }];

/** Navigation réduite aux deux profils : Admin et Employé. */
const AppSidebar: React.FC = () => {
  const { isExpanded, isMobileOpen, isHovered, setIsHovered } = useSidebar();
  const { utilisateur, deconnecter } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [confirmationDeconnexion, setConfirmationDeconnexion] = useState(false);
  const items = utilisateur?.role === "employe" ? ITEMS_EMPLOYE : ITEMS_ADMIN;
  const ouvert = isExpanded || isHovered || isMobileOpen;

  const seDeconnecter = async () => {
    setConfirmationDeconnexion(false);
    deconnecter();
    navigate("/connexion", { replace: true });
  };

  return (
    <aside
      className={`fixed mt-16 flex flex-col lg:mt-0 top-0 px-5 left-0 bg-white dark:bg-gray-900 dark:border-gray-800 text-gray-900 h-screen transition-all duration-300 ease-in-out z-20 border-r border-gray-200
        ${ouvert ? "w-[290px]" : "w-[90px]"}
        ${isMobileOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
      onMouseEnter={() => !isExpanded && setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className={`py-8 flex ${ouvert ? "justify-start" : "lg:justify-center"}`}>
        <Link to="/">
          {ouvert ? (
            <>
              <img className="dark:hidden" src="/images/logo/logo.svg" alt="RHConnect Lite" width={216} height={40} />
              <img className="hidden dark:block" src="/images/logo/logo-dark.svg" alt="RHConnect Lite" width={216} height={40} />
            </>
          ) : (
            <img src="/images/logo/logo-icon.svg" alt="RHConnect Lite" width={32} height={32} />
          )}
        </Link>
      </div>

      <div className="flex flex-col overflow-y-auto duration-300 ease-linear no-scrollbar">
        <nav className="mb-6">
          <h2
            className={`mb-4 flex text-xs uppercase leading-[20px] text-gray-400 ${
              ouvert ? "justify-start" : "lg:justify-center"
            }`}
          >
            {ouvert ? "Navigation" : <HorizontaLDots className="size-6" />}
          </h2>
          <ul className="flex flex-col gap-2">
            {items.map(item => {
              const actif = location.pathname === item.path;
              return (
                <li key={item.path}>
                  <Link
                    to={item.path}
                    title={item.name}
                    className={`menu-item group ${actif ? "menu-item-active" : "menu-item-inactive"}`}
                  >
                    <span
                      className={`menu-item-icon-size ${
                        actif ? "menu-item-icon-active" : "menu-item-icon-inactive"
                      }`}
                    >
                      {item.icon}
                    </span>
                    {ouvert && <span className="menu-item-text">{item.name}</span>}
                  </Link>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                onClick={() => setConfirmationDeconnexion(true)}
                title="Se déconnecter"
                className="menu-item group menu-item-inactive w-full"
              >
                <span className="menu-item-icon-size menu-item-icon-inactive">
                  <LockIcon />
                </span>
                {ouvert && <span className="menu-item-text">Se déconnecter</span>}
              </button>
            </li>
          </ul>
        </nav>

        {ouvert && utilisateur && (
          <p className="px-2 text-xs text-gray-500 dark:text-gray-400">
            {utilisateur.prenom} {utilisateur.nom} · {utilisateur.role === "admin" ? "Admin" : "Employé"}
          </p>
        )}
      </div>

      <ConfirmDialog
        ouvert={confirmationDeconnexion}
        titre="Se déconnecter ?"
        message="Vous allez quitter la session de ce poste. Les données locales restent enregistrées."
        confirmation="Se déconnecter"
        ton="neutre"
        onConfirmer={seDeconnecter}
        onAnnuler={() => setConfirmationDeconnexion(false)}
      />
    </aside>
  );
};

export default AppSidebar;
