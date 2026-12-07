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
import { demarrerSauvegardeAuto } from "./lib/sauvegardeAuto.ts";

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
demarrerSauvegardeAuto();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    /* `updateViaCache: "none"` force la vérification de sw.js sur le réseau :
       sans cela, Chrome/Brave pouvaient conserver un service worker obsolète
       qui resservait l'ancien worker SQLite depuis son cache. */
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then(enregistrement => enregistrement.update().catch(() => undefined))
      .catch(erreur => {
        console.error("Enregistrement du service worker impossible :", erreur);
      });
  });
}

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
