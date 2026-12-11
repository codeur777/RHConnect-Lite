import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import { useToast } from "../../context/toast";
import {
  CheckLineIcon,
  CloseLineIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  TrashBinIcon,
} from "../../icons";
import {
  activerPoste,
  desactiverPoste,
  HORAIRES_DEFAUT,
  HORAIRES_FLEXIBLE,
  listerPostes,
  modifierPoste,
  supprimerPoste,
  type HorairesPoste,
  type ModePoste,
  type Poste,
} from "../../lib/employes";

interface Edition extends HorairesPoste {
  id: string;
  libelle: string;
  mode: ModePoste;
}

/** Liste, horaires et état des postes : page séparée de la création. */
export default function ListePostes() {
  const toast = useToast();
  const [postes, setPostes] = useState<Poste[]>([]);
  const [edition, setEdition] = useState<Edition | null>(null);
  const [posteASupprimer, setPosteASupprimer] = useState<Poste | null>(null);
  const [chargement, setChargement] = useState(true);
  const [occupe, setOccupe] = useState(false);

  const recharger = useCallback(async () => setPostes(await listerPostes()), []);

  useEffect(() => {
    recharger()
      .catch(erreur => toast.erreur(erreur instanceof Error ? erreur.message : String(erreur)))
      .finally(() => setChargement(false));
  }, [recharger, toast]);

  const enregistrerPoste = async () => {
    if (!edition) return;
    setOccupe(true);
    try {
      await modifierPoste(edition.id, edition);
      setEdition(null);
      await recharger();
      toast.succes("Poste mis à jour.");
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  };

  const basculerEtat = async (poste: Poste) => {
    setOccupe(true);
    try {
      if (poste.actif) {
        await desactiverPoste(poste.id);
        toast.attention(`Poste « ${poste.libelle} » désactivé.`);
      } else {
        await activerPoste(poste.id);
        toast.succes(`Poste « ${poste.libelle} » réactivé.`);
      }
      await recharger();
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  };

  const supprimer = async () => {
    const poste = posteASupprimer;
    if (!poste) return;
    setOccupe(true);
    try {
      await supprimerPoste(poste.id);
      await recharger();
      toast.succes(`Poste « ${poste.libelle} » supprimé.`);
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setPosteASupprimer(null);
      setOccupe(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Liste des postes</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Consultez les horaires, modifiez-les, activez, désactivez ou supprimez un poste.
          </p>
        </div>
        <Link
          to="/postes"
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          <PlusIcon className="size-4" aria-hidden="true" />
          Créer un poste
        </Link>
      </header>

      <section className="overflow-x-auto rounded-2xl bg-white shadow-sm dark:bg-gray-900">
        <h2 className="px-5 pt-5 text-lg font-semibold text-gray-900 dark:text-white">
          Postes et horaires configurés
        </h2>
        <table className="mt-3 w-full min-w-[900px] text-left text-sm">
          <thead className="border-b border-gray-200 text-xs uppercase text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <tr>
              <th className="px-5 py-3">Libellé</th>
              <th className="px-5 py-3">Mode</th>
              <th className="px-5 py-3">Arrivée</th>
              <th className="px-5 py-3">Pause</th>
              <th className="px-5 py-3">Départ</th>
              <th className="px-5 py-3">Employés actifs</th>
              <th className="px-5 py-3">Statut</th>
              <th className="px-5 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {postes.map(poste => (
              <PosteLigne
                key={poste.id}
                poste={poste}
                edition={edition?.id === poste.id ? edition : null}
                occupe={occupe}
                onModifier={() =>
                  setEdition({
                    id: poste.id,
                    libelle: poste.libelle,
                    mode: poste.mode,
                    heure_arrivee: poste.heure_arrivee,
                    debut_pause: poste.debut_pause,
                    fin_pause: poste.fin_pause,
                    heure_depart: poste.heure_depart,
                  })
                }
                onChangerLibelle={valeur =>
                  setEdition(etat => (etat ? { ...etat, libelle: valeur } : etat))
                }
                onChangerMode={valeur =>
                  setEdition(etat =>
                    etat
                      ? {
                          ...etat,
                          mode: valeur,
                          ...(valeur === "flexible"
                            ? HORAIRES_FLEXIBLE
                            : etat.mode === "flexible"
                              ? HORAIRES_DEFAUT
                              : {}),
                        }
                      : etat,
                  )
                }
                onChanger={(cle, valeur) =>
                  setEdition(etat => (etat ? { ...etat, [cle]: valeur } : etat))
                }
                onDefaut={() =>
                  setEdition(etat => (etat ? { ...etat, ...HORAIRES_DEFAUT } : etat))
                }
                onAnnuler={() => setEdition(null)}
                onEnregistrer={enregistrerPoste}
                onBasculer={() => basculerEtat(poste)}
                onSupprimer={() => setPosteASupprimer(poste)}
              />
            ))}
            {!chargement && !postes.length && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-gray-500 dark:text-gray-400">
                  Aucun poste déclaré.
                </td>
              </tr>
            )}
            {chargement && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-gray-500 dark:text-gray-400">
                  Chargement de la liste…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <ConfirmDialog
        ouvert={posteASupprimer !== null}
        titre="Supprimer ce poste ?"
        message={
          posteASupprimer
            ? `Le poste « ${posteASupprimer.libelle} » sera définitivement supprimé. Tous les employés doivent d'abord être rattachés à un autre poste.`
            : ""
        }
        confirmation="Supprimer le poste"
        onConfirmer={supprimer}
        onAnnuler={() => setPosteASupprimer(null)}
      />
    </div>
  );
}

function PosteLigne({
  poste,
  edition,
  occupe,
  onModifier,
  onChangerLibelle,
  onChangerMode,
  onChanger,
  onDefaut,
  onAnnuler,
  onEnregistrer,
  onBasculer,
  onSupprimer,
}: {
  poste: Poste;
  edition: Edition | null;
  occupe: boolean;
  onModifier: () => void;
  onChangerLibelle: (valeur: string) => void;
  onChangerMode: (valeur: ModePoste) => void;
  onChanger: (cle: keyof HorairesPoste, valeur: string) => void;
  onDefaut: () => void;
  onAnnuler: () => void;
  onEnregistrer: () => void;
  onBasculer: () => void;
  onSupprimer: () => void;
}) {
  if (edition) {
    return (
      <>
        <tr className="text-gray-700 dark:text-gray-200">
          <td className="px-5 py-3 font-medium">{poste.libelle}</td>
          <td colSpan={7} className="px-5 py-3 text-xs text-gray-500">
            Modification du libellé, du mode et des horaires
          </td>
        </tr>
        <tr className="bg-gray-50 dark:bg-gray-800/50">
          <td colSpan={8} className="px-5 py-4">
            <label className="flex flex-col gap-1 text-xs font-medium">
              Libellé du poste
              <input
                aria-label={`Libellé de ${poste.libelle}`}
                required
                minLength={2}
                maxLength={60}
                value={edition.libelle}
                onChange={evenement => onChangerLibelle(evenement.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </label>
            <label className="mt-3 flex flex-col gap-1 text-xs font-medium">
              Mode du poste
              <select
                aria-label={`Mode de ${poste.libelle}`}
                value={edition.mode}
                onChange={evenement => onChangerMode(evenement.target.value as ModePoste)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                <option value="standard">Standard — horaires fixes et pause</option>
                <option value="flexible">Flexible — arrivée et départ uniquement</option>
              </select>
            </label>
            {edition.mode === "standard" ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {(
                  [
                    ["heure_arrivee", "Heure d'arrivée"],
                    ["debut_pause", "Début de pause"],
                    ["fin_pause", "Fin de pause"],
                    ["heure_depart", "Heure de départ"],
                  ] as Array<[keyof HorairesPoste, string]>
                ).map(([cle, libelle]) => (
                  <label key={cle} className="flex flex-col gap-1 text-xs font-medium">
                    {libelle}
                    <input
                      aria-label={`${libelle} de ${poste.libelle}`}
                      type="time"
                      required
                      value={edition[cle]}
                      onChange={evenement => onChanger(cle, evenement.target.value)}
                      className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    />
                  </label>
                ))}
              </div>
            ) : (
              <p className="mt-3 rounded-lg bg-sky-50 p-3 text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                Poste flexible : aucun horaire fixe. Les employés enregistrent plusieurs arrivées et
                départs par jour, sans retard calculé. La pause et la reprise sont refusées.
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onEnregistrer}
                disabled={occupe}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700 disabled:opacity-50"
              >
                <CheckLineIcon className="size-4" aria-hidden="true" />
                Enregistrer
              </button>
              {edition.mode === "standard" && (
                <button
                  type="button"
                  onClick={onDefaut}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-700 dark:text-gray-200"
                >
                  Valeurs par défaut
                </button>
              )}
              <button
                type="button"
                onClick={onAnnuler}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-700 dark:text-gray-200"
              >
                <CloseLineIcon className="size-4" aria-hidden="true" />
                Annuler
              </button>
            </div>
          </td>
        </tr>
      </>
    );
  }

  const flexible = poste.mode === "flexible";

  return (
    <tr className="text-gray-700 dark:text-gray-200">
      <td className="px-5 py-3 font-medium">{poste.libelle}</td>
      <td className="px-5 py-3">
        <span
          className={
            flexible
              ? "rounded-full bg-sky-100 px-2 py-1 text-xs text-sky-800 dark:bg-sky-950 dark:text-sky-200"
              : "rounded-full bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300"
          }
        >
          {flexible ? "Flexible" : "Standard"}
        </span>
      </td>
      <td className="px-5 py-3">{flexible ? "—" : poste.heure_arrivee}</td>
      <td className="px-5 py-3">
        {flexible ? "—" : `${poste.debut_pause}–${poste.fin_pause}`}
      </td>
      <td className="px-5 py-3">{flexible ? "—" : poste.heure_depart}</td>
      <td className="px-5 py-3">{poste.employes_actifs}</td>
      <td className="px-5 py-3">
        <span
          className={
            poste.actif
              ? "rounded-full bg-green-100 px-2 py-1 text-xs text-green-800 dark:bg-green-950 dark:text-green-200"
              : "rounded-full bg-gray-200 px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300"
          }
        >
          {poste.actif ? "Actif" : "Désactivé"}
        </span>
      </td>
      <td className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onModifier}
            className="inline-flex items-center gap-1 text-xs text-brand-600 hover:underline dark:text-brand-400"
          >
            <PencilIcon className="size-4" aria-hidden="true" />
            Modifier
          </button>
          <button
            type="button"
            onClick={onBasculer}
            disabled={occupe}
            className="inline-flex items-center gap-1 text-xs text-gray-700 hover:underline disabled:opacity-50 dark:text-gray-200"
          >
            <RefreshIcon className="size-4" aria-hidden="true" />
            {poste.actif ? "Désactiver" : "Activer"}
          </button>
          <button
            type="button"
            onClick={onSupprimer}
            className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline dark:text-red-400"
          >
            <TrashBinIcon className="size-4" aria-hidden="true" />
            Supprimer
          </button>
        </div>
      </td>
    </tr>
  );
}
