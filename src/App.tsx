import { BrowserRouter as Router, Routes, Route } from "react-router";
import { GardePoste, RequireRole } from "./components/common/RequireRole";
import AppLayout from "./layout/AppLayout";
import PageMeta from "./components/common/PageMeta";
import Accueil from "./pages/Accueil";
import Connexion from "./pages/AuthPages/Connexion";
import TableauBord from "./pages/Administration/TableauBord";
import Employes from "./pages/Administration/Employes";
import ListeEmployes from "./pages/Administration/ListeEmployes";
import Parametres from "./pages/Administration/Parametres";
import Aide from "./pages/Administration/Aide";
import Postes from "./pages/Administration/Postes";
import ListePostes from "./pages/Administration/ListePostes";
import Pointages from "./pages/Administration/Pointages";
import Synthese from "./pages/Administration/Synthese";
import Notifications from "./pages/Administration/Notifications";
import Pointage from "./pages/Pointage/Pointage";
import Wizard from "./pages/Configuration/Wizard";
import Diagnostic from "./pages/Diagnostic/Diagnostic";
import NotFound from "./pages/OtherPage/NotFound";

export default function App() {
  return (
    <Router>
      <PageMeta title="RHConnect Lite — Pointage" description="Pointage local et Google Sheets." />
      <Routes>
        {/* Le wizard reste hors garde : c'est lui qui configure le Sheet et crée l'Admin. */}
        <Route path="/configurer" element={<Wizard />} />

        <Route element={<GardePoste />}>
          <Route path="/connexion" element={<Connexion />} />
          {/* Écran public du service : pas de session requise pour pointer. */}
          <Route path="/" element={<Accueil />} />

          <Route element={<RequireRole />}>
            <Route element={<AppLayout />}>
              <Route path="/pointage" element={<Pointage />} />
              <Route element={<RequireRole role="admin" />}>
                <Route path="/dashboard" element={<TableauBord />} />
                <Route path="/diagnostic" element={<Diagnostic />} />
                <Route path="/employes" element={<Employes />} />
                <Route path="/employes/liste" element={<ListeEmployes />} />
                <Route path="/parametres" element={<Parametres />} />
                <Route path="/postes" element={<Postes />} />
                <Route path="/postes/liste" element={<ListePostes />} />
                <Route path="/pointages" element={<Pointages />} />
                <Route path="/synthese" element={<Synthese />} />
                <Route path="/notifications" element={<Notifications />} />
                <Route path="/aide" element={<Aide />} />
              </Route>
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Router>
  );
}
