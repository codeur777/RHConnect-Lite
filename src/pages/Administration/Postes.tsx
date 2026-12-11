import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ListIcon, TimeIcon } from "../../icons";
import { useToast } from "../../context/toast";
import {
  creerPoste,
  HORAIRES_DEFAUT,
  HORAIRES_FLEXIBLE,
  type HorairesPoste,
  type ModePoste,
} from "../../lib/employes";

/** Création d'un poste et de ses horaires par défaut : réservé au compte Admin. */
export default function Postes() {
  const toast = useToast();
  const [libelle, setLibelle] = useState("");
  const [mode, setMode] = useState<ModePoste>("standard");
  const [horaires, setHoraires] = useState<HorairesPoste>({ ...HORAIRES_DEFAUT });
  const [occupe, setOccupe] = useState(false);

  const ajouter = async (evenement: FormEvent) => {
    evenement.preventDefault();
    setOccupe(true);
    try {
      await creerPoste(
        libelle,
        mode === "flexible" ? HORAIRES_FLEXIBLE : horaires,
        mode,
      );
      const cree = libelle.trim();
      setLibelle("");
      setMode("standard");
      setHoraires({ ...HORAIRES_DEFAUT });
      toast.succes(
        mode === "flexible"
          ? `Poste « ${cree} » créé en mode flexible (arrivée/départ uniquement).`
          : `Poste « ${cree} » créé avec ses horaires.`,
      );
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  };

  const champHoraire = (
    libelleChamp: string,
    valeur: string,
    onChange: (valeur: string) => void,
  ) => (
    <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
      {libelleChamp}
      <input
        aria-label={libelleChamp}
        type="time"
        required
        value={valeur}
        onChange={evenement => onChange(evenement.target.value)}
        className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
      />
    </label>
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Créer un poste</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Définissez les horaires applicables dès la création. La liste et la gestion des postes se
            trouvent sur une page séparée.
          </p>
        </div>
        <Link
          to="/postes/liste"
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <ListIcon className="size-4" aria-hidden="true" />
          Voir la liste des postes
        </Link>
      </header>

      <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
          <TimeIcon className="size-5" aria-hidden="true" />
          Nouveau poste et horaires
        </h2>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Mode standard : arrivée 07:30, pause 12:00–14:00, départ 17:30. Mode flexible : arrivée et
          départ uniquement, sans horaire fixe ni retard.
        </p>
        <form onSubmit={ajouter} className="mt-4 flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Libellé du poste
            <input
              aria-label="Libellé du poste"
              required
              minLength={2}
              maxLength={60}
              placeholder="Ex. : Accueil, Production, Enseignant"
              value={libelle}
              onChange={evenement => setLibelle(evenement.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Mode du poste
            <select
              aria-label="Mode du poste"
              value={mode}
              onChange={evenement => setMode(evenement.target.value as ModePoste)}
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              <option value="standard">Standard — horaires fixes et pause</option>
              <option value="flexible">Flexible — arrivée et départ uniquement</option>
            </select>
          </label>
          {mode === "standard" ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {champHoraire("Heure d'arrivée", horaires.heure_arrivee, valeur =>
                setHoraires(etat => ({ ...etat, heure_arrivee: valeur })),
              )}
              {champHoraire("Début de pause", horaires.debut_pause, valeur =>
                setHoraires(etat => ({ ...etat, debut_pause: valeur })),
              )}
              {champHoraire("Fin de pause", horaires.fin_pause, valeur =>
                setHoraires(etat => ({ ...etat, fin_pause: valeur })),
              )}
              {champHoraire("Heure de départ", horaires.heure_depart, valeur =>
                setHoraires(etat => ({ ...etat, heure_depart: valeur })),
              )}
            </div>
          ) : (
            <p className="rounded-lg bg-sky-50 p-3 text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-200">
              Poste flexible : aucun horaire fixe. Les employés enregistrent plusieurs arrivées et
              départs par jour, sans retard calculé. La pause et la reprise sont refusées.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={occupe}
              className="rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {occupe ? "Création…" : "Créer le poste"}
            </button>
            {mode === "standard" && (
              <button
                type="button"
                onClick={() => setHoraires({ ...HORAIRES_DEFAUT })}
                className="rounded-lg border border-gray-300 px-5 py-3 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Valeurs par défaut
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
