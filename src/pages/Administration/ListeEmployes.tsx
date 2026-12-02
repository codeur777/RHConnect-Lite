import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import BadgeInfosDialog from "../../components/common/BadgeInfosDialog";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import EnrolementBiometrieDialog from "../../components/common/EnrolementBiometrieDialog";
import { EyeIcon, FingerprintIcon, PlusIcon, TrashBinIcon } from "../../icons";
import { useToast } from "../../context/toast";
import {
  listerEmployes,
  listerPostes,
  modifierEmploye,
  supprimerEmploye,
  type Employe,
  type Poste,
} from "../../lib/employes";

/** Liste et gestion des employés : page dédiée, séparée du formulaire d'ajout. */
export default function ListeEmployes() {
  const toast = useToast();
  const [postes, setPostes] = useState<Poste[]>([]);
  const [employes, setEmployes] = useState<Employe[]>([]);
  const [chargement, setChargement] = useState(true);
  const [employeASupprimer, setEmployeASupprimer] = useState<Employe | null>(null);
  const [employeAAfficherId, setEmployeAAfficherId] = useState<string | null>(null);
  const [employeAEnrolerId, setEmployeAEnrolerId] = useState<string | null>(null);

  const recharger = useCallback(async () => {
    const [listePostes, listeEmployes] = await Promise.all([listerPostes(), listerEmployes()]);
    setPostes(listePostes);
    setEmployes(listeEmployes);
  }, []);

  useEffect(() => {
    recharger()
      .catch(erreur => toast.erreur(erreur instanceof Error ? erreur.message : String(erreur)))
      .finally(() => setChargement(false));
  }, [recharger, toast]);

  const modifier = async (employe: Employe, changement: { actif?: boolean; posteId?: string }) => {
    try {
      await modifierEmploye(employe.id, {
        actif: changement.actif ?? Boolean(employe.actif),
        posteId: changement.posteId !== undefined ? changement.posteId || null : employe.poste_id,
      });
      await recharger();
      toast.succes("Employé mis à jour.");
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    }
  };

  const supprimer = async () => {
    const employe = employeASupprimer;
    if (!employe) return;
    try {
      await supprimerEmploye(employe.id);
      await recharger();
      toast.succes(`Employé ${employe.prenom} ${employe.nom} supprimé.`);
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setEmployeASupprimer(null);
    }
  };

  const employeAAfficher = employes.find(employe => employe.id === employeAAfficherId) ?? null;
  const employeAEnroler = employes.find(employe => employe.id === employeAEnrolerId) ?? null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Liste des employés</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {employes.length} employé(s) enregistré(s) sur ce poste.
          </p>
        </div>
        <Link
          to="/employes"
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          <PlusIcon className="size-4" aria-hidden="true" />
          Ajouter un employé
        </Link>
      </header>

      <section className="overflow-x-auto rounded-2xl bg-white shadow-sm dark:bg-gray-900">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="border-b border-gray-200 text-xs uppercase text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <tr>
              <th className="px-5 py-3">Employé</th>
              <th className="px-5 py-3">Matricule</th>
              <th className="px-5 py-3">E-mail</th>
              <th className="px-5 py-3">Poste</th>
              <th className="px-5 py-3">Biométrie</th>
              <th className="px-5 py-3">Badge</th>
              <th className="px-5 py-3">Actif</th>
              <th className="px-5 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {employes.map(employe => (
              <tr key={employe.id} className="text-gray-700 dark:text-gray-200">
                <td className="px-5 py-3">
                  {employe.prenom} {employe.nom}
                </td>
                <td className="px-5 py-3 font-mono text-xs">{employe.matricule || "—"}</td>
                <td className="px-5 py-3">{employe.email}</td>
                <td className="px-5 py-3">
                  <select
                    aria-label={`Poste de ${employe.prenom} ${employe.nom}`}
                    value={employe.poste_id || ""}
                    onChange={evenement => modifier(employe, { posteId: evenement.target.value })}
                    className="rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="">Sans poste</option>
                    {postes.map(poste => (
                      <option key={poste.id} value={poste.id} disabled={!poste.actif}>
                        {poste.libelle}
                        {poste.actif ? "" : " (désactivé)"}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap gap-1 text-xs">
                    <span
                      className={`rounded px-2 py-0.5 ${
                        employe.visage_enregistre
                          ? employe.visage_lisible
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                            : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"
                          : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                      }`}
                      title={
                        employe.visage_enregistre && !employe.visage_lisible
                          ? "Modèle illisible : réinitialisez la biométrie puis ré-enrôlez"
                          : undefined
                      }
                    >
                      {employe.visage_enregistre && !employe.visage_lisible
                        ? "Visage illisible"
                        : "Visage"}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 ${
                        employe.empreinte_enregistre
                          ? employe.empreinte_lisible
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                            : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"
                          : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                      }`}
                      title={
                        employe.empreinte_enregistre && !employe.empreinte_lisible
                          ? "Modèle illisible : réinitialisez la biométrie puis ré-enrôlez"
                          : undefined
                      }
                    >
                      {employe.empreinte_enregistre && !employe.empreinte_lisible
                        ? "Empreinte illisible"
                        : "Empreinte"}
                    </span>
                  </div>
                </td>
                <td className="px-5 py-3">{employe.badge_present ? "présent" : "absent"}</td>
                <td className="px-5 py-3">
                  <button
                    type="button"
                    onClick={() => modifier(employe, { actif: !employe.actif })}
                    className={`rounded px-2 py-1 text-xs ${
                      employe.actif
                        ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200"
                        : "bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {employe.actif ? "Actif" : "Désactivé"}
                  </button>
                </td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setEmployeAAfficherId(employe.id)}
                      className="inline-flex items-center gap-1 text-xs text-brand-600 hover:underline dark:text-brand-400"
                    >
                      <EyeIcon className="size-4" aria-hidden="true" />
                      Voir les infos
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmployeAEnrolerId(employe.id)}
                      disabled={
                        !employe.actif ||
                        Boolean(
                          employe.visage_enregistre &&
                            employe.empreinte_enregistre &&
                            employe.visage_lisible &&
                            employe.empreinte_lisible,
                        )
                      }
                      title={
                        !employe.actif
                          ? "Employé désactivé"
                          : employe.visage_enregistre &&
                              employe.empreinte_enregistre &&
                              employe.visage_lisible &&
                              employe.empreinte_lisible
                            ? "Biométrie complète et lisible"
                            : (employe.visage_enregistre && !employe.visage_lisible) ||
                                (employe.empreinte_enregistre && !employe.empreinte_lisible)
                              ? "Modèle illisible : ouvrez pour réinitialiser puis ré-enrôler"
                              : "Enregistrer le visage et/ou l'empreinte"
                      }
                      className="inline-flex items-center gap-1 text-xs text-brand-600 hover:underline disabled:cursor-not-allowed disabled:text-gray-400 disabled:no-underline dark:text-brand-400 dark:disabled:text-gray-600"
                    >
                      <FingerprintIcon className="size-4" aria-hidden="true" />
                      Enregistrer la biométrie
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmployeASupprimer(employe)}
                      aria-label={`Supprimer ${employe.prenom} ${employe.nom}`}
                      className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline dark:text-red-400"
                    >
                      <TrashBinIcon className="size-4" aria-hidden="true" />
                      Supprimer
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!chargement && !employes.length && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-gray-500 dark:text-gray-400">
                  Aucun employé créé sur ce poste.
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

      <BadgeInfosDialog
        employe={employeAAfficher}
        onFermer={() => setEmployeAAfficherId(null)}
      />

      <EnrolementBiometrieDialog
        employe={employeAEnroler}
        onFermer={() => setEmployeAEnrolerId(null)}
        onEnrole={recharger}
      />

      <ConfirmDialog
        ouvert={employeASupprimer !== null}
        titre="Supprimer cet employé ?"
        message={
          employeASupprimer
            ? `${employeASupprimer.prenom} ${employeASupprimer.nom} sera définitivement supprimé. Cette action est irréversible.`
            : ""
        }
        confirmation="Supprimer"
        onConfirmer={supprimer}
        onAnnuler={() => setEmployeASupprimer(null)}
      />
    </div>
  );
}
