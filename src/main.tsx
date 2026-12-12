import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "swiper/swiper-bundle.css";
import "flatpickr/dist/flatpickr.css";
import App from "./App.tsx";
import ToastProvider from "./components/common/ToastProvider.tsx";
import { AppWrapper } from "./components/common/PageMeta.tsx";
import { SessionProvider } from "./context/SessionContext.tsx";
import { ThemeProvider } from "./context/ThemeContext.tsx";
import { reessayerConsommation } from "./lib/activation";

/**
 * Demande un stockage persistant : sans cela, Chrome peut évincer la base OPFS
 * (pointages non synchronisés, configuration, employés) quand l'espace disque
 * manque. La demande est silencieuse et ne bloque jamais le démarrage.
 */
function demanderStockagePersistant() {
  if (!navigator.storage?.persist) return;
  navigator.storage
    .persisted()
    .then(deja => (deja ? undefined : navigator.storage.persist()))
    .catch(() => undefined);
}

demanderStockagePersistant();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  /* La mise à jour est strictement manuelle : on enregistre le service worker
     sans jamais forcer `registration.update()`. Une nouvelle version reste en
     attente jusqu'au bouton « Mettre à jour » de Paramètres. */
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch(erreur => {
      console.error("Enregistrement du service worker impossible :", erreur);
    });

  /* Transition unique depuis l'ancien service worker : si le contrôleur change
     sans action de l'utilisateur, on recharge une seule fois pour afficher la
     version installée par ce mécanisme. Une toute première installation n'a
     aucun contrôleur au chargement : inutile de recharger la page. */
  const avaitControleur = Boolean(navigator.serviceWorker.controller);
  let rechargementControleur = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!avaitControleur || rechargementControleur) return;
    rechargementControleur = true;
    window.location.reload();
  });
}

/* Une consommation de code interrompue par une panne réseau est rejouée au
   démarrage suivant, sans bloquer l'application. */
reessayerConsommation().catch(() => undefined);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <ThemeProvider>
        <SessionProvider>
          <AppWrapper>
            <App />
          </AppWrapper>
        </SessionProvider>
      </ThemeProvider>
    </ToastProvider>
  </StrictMode>,
);
