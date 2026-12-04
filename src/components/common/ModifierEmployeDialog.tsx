import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CloseLineIcon, FingerprintIcon } from "../../icons";
import type { Employe, Poste } from "../../lib/employes";
import ChampPhoto from "./ChampPhoto";

export interface ValeursEditionEmploye {
  nom: string;
  prenom: string;
  email: string;
  posteId: string | null;
  actif: boolean;
  /** Photo de référence ; null lorsque l'employé n'en a pas encore. */
  photo: string | null;
}

interface Props {
  employe: Employe | null;
  postes: Poste[];
  onFermer: () => void;
  /** Ouvre l'enrôlement biométrique pour cet employé (remplacement inclus). */
  onBiometrie: () => void;
  /** Enregistre les modifications ; renvoie false si la mise à jour a échoué. */
  onEnregistre: (valeurs: ValeursEditionEmploye) => Promise<boolean>;
}

/** Modification complète d'un employé : identité, poste, état et biométrie. */
export default function ModifierEmployeDialog({
  employe,
  postes,
  onFermer,
  onBiometrie,
  onEnregistre,
}: Props) {
  const [form, setForm] = useState<ValeursEditionEmploye>({
    nom: "",
    prenom: "",
    email: "",
    posteId: null,
    actif: true,
    photo: null,
  });
  const [occupe, setOccupe] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!employe) return;
    setForm({
      nom: employe.nom,
      prenom: employe.prenom,
      email: employe.email,
      posteId: employe.poste_id,
      actif: Boolean(employe.actif),
      photo: employe.photo,
    });
    setOccupe(false);
  }, [employe]);

  useEffect(() => {
    if (!employe) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    const premierChamp = dialogRef.current?.querySelector<HTMLElement>("input, select");
    (premierChamp ?? dialogRef.current?.querySelector<HTMLElement>("button"))?.focus();
    return () => document.removeEventListener("keydown", gererTouche);
  }, [employe, occupe, onFermer]);

  if (!employe) return null;

  const soumettre = async (evenement: FormEvent) => {
    evenement.preventDefault();
    setOccupe(true);
    try {
      await onEnregistre(form);
    } finally {
      setOccupe(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !occupe) onFermer();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modifier-employe-titre"
        className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="modifier-employe-titre"
              className="text-xl font-semibold text-gray-900 dark:text-white"
            >
              Modifier l'employé
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {employe.prenom} {employe.nom}
              {employe.matricule ? ` · ${employe.matricule}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            disabled={occupe}
            aria-label="Fermer la modification de l'employé"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={soumettre} className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Nom
            <input
              required
              value={form.nom}
              onChange={evenement => setForm({ ...form, nom: evenement.target.value })}
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Prénom
            <input
              required
              value={form.prenom}
              onChange={evenement => setForm({ ...form, prenom: evenement.target.value })}
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300 sm:col-span-2">
            E-mail
            <input
              required
              type="email"
              value={form.email}
              onChange={evenement => setForm({ ...form, email: evenement.target.value })}
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Poste
            <select
              value={form.posteId || ""}
              onChange={evenement =>
                setForm({ ...form, posteId: evenement.target.value || null })
              }
              className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            >
              <option value="">Sans poste</option>
              {postes.map(poste => (
                <option key={poste.id} value={poste.id} disabled={!poste.actif}>
                  {poste.libelle}
                  {poste.actif ? "" : " (désactivé)"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-3 self-end rounded-lg border border-gray-300 px-4 py-3 text-sm dark:border-gray-700">
            <input
              type="checkbox"
              checked={form.actif}
              onChange={evenement => setForm({ ...form, actif: evenement.target.checked })}
              className="size-4"
            />
            Compte actif
          </label>

          <ChampPhoto
            photo={form.photo}
            onChange={photo => setForm({ ...form, photo: photo || null })}
            disabled={occupe}
            permettreRetrait={false}
            aide="Remplacez la photo de référence si elle est absente ou non conforme. Elle est comparée aux captures de pointage badge."
          />

          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <button
              type="submit"
              disabled={occupe}
              className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {occupe ? "Enregistrement…" : "Enregistrer les modifications"}
            </button>
            <button
              type="button"
              onClick={onBiometrie}
              disabled={occupe || !employe.actif}
              title={!employe.actif ? "Réactivez l'employé avant l'enrôlement." : undefined}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <FingerprintIcon className="size-4" aria-hidden="true" />
              Gérer la biométrie
            </button>
            <button
              type="button"
              onClick={onFermer}
              disabled={occupe}
              className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm text-gray-500 disabled:opacity-40 dark:border-gray-700 dark:text-gray-400"
            >
              Annuler
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
