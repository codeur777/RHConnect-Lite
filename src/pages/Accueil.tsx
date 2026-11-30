import Pointage from "./Pointage/Pointage";

/**
 * Écran posé à l'entrée du service : les quatre actions de pointage sont
 * accessibles sans session. L'accès Admin passe par le bouton en haut à droite.
 * Sans configuration, `GardePoste` affiche l'assistant d'installation à la place.
 */
export default function Accueil() {
  return <Pointage kiosque />;
}
