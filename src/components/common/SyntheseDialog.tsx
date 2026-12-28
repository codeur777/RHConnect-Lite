import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CloseLineIcon, RefreshIcon, TableIcon } from "../../icons";
import {
  COLONNES_FUSIONNEES_ENSEIGNANT,
  COLONNES_SYNTHESE_EMPLOYE,
  COLONNES_SYNTHESE_ENSEIGNANT,
  NON_MARQUE,
  construireSyntheseEmploye,
  construireSyntheseEnseignant,
  type LigneSyntheseEnseignant,
  type TypeSynthese,
} from "../../lib/synthese";
import { chargerDonneesSyntheseLocale, type DonneesSyntheseLocale } from "../../lib/syntheseLocale";

interface Props {
  type: TypeSynthese | null;
  /** Vrai uniquement si le site possède réellement les deux types de synthèse. */
  deuxTypes: boolean;
  onChangerType: (type: TypeSynthese) => void;
  onFermer: () => void;
}

/** Découpe les lignes déjà regroupées en blocs contigus Date + Matricule. */
function decouperEnBlocs(lignes: LigneSyntheseEnseignant[]): LigneSyntheseEnseignant[][] {
  const blocs: LigneSyntheseEnseignant[][] = [];
  for (const ligne of lignes) {
    const courant = blocs[blocs.length - 1];
    if (ligne.premierDuBloc || !courant) blocs.push([ligne]);
    else courant.push(ligne);
  }
  return blocs;
}

function correspondRecherche(valeurs: Array<string | null | undefined>, terme: string): boolean {
  if (!terme) return true;
  const aiguille = terme.trim().toLowerCase();
  if (!aiguille) return true;
  return valeurs.some(valeur => String(valeur || "").toLowerCase().includes(aiguille));
}

function dateAffichee(dateIso: string): string {
  if (!dateIso) return "—";
  const [annee, mois, jour] = dateIso.split("-");
  return annee && mois && jour ? `${jour}/${mois}/${annee}` : dateIso;
}

/**
 * Affichage web des onglets « Synthèse Employé » (17 colonnes) et « Synthèse
 * Enseignant » (10 colonnes A:J, colonnes A:E et I fusionnées par bloc Date +
 * Matricule via rowSpan, « Non-marqué » en rouge).
 */
export default function SyntheseDialog({ type, deuxTypes, onChangerType, onFermer }: Props) {
  const ouvert = type !== null;
  const [donnees, setDonnees] = useState<DonneesSyntheseLocale | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState("");
  const [filtreDate, setFiltreDate] = useState("");
  const [recherche, setRecherche] = useState("");
  const fermerRef = useRef(onFermer);
  fermerRef.current = onFermer;

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur("");
    try {
      setDonnees(await chargerDonneesSyntheseLocale());
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setChargement(false);
    }
  }, []);

  useEffect(() => {
    if (!ouvert) return;
    setFiltreDate("");
    setRecherche("");
    void charger();
    const rafraichir = () => void charger();
    window.addEventListener("rhcl:file-change", rafraichir);
    return () => window.removeEventListener("rhcl:file-change", rafraichir);
  }, [ouvert, charger]);

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") fermerRef.current();
    };
    document.addEventListener("keydown", gererTouche);
    const debordementPrecedent = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", gererTouche);
      document.body.style.overflow = debordementPrecedent;
    };
  }, [ouvert]);

  const lignesEmploye = useMemo(
    () => construireSyntheseEmploye(donnees?.pointages ?? []),
    [donnees],
  );
  const lignesEnseignant = useMemo(
    () => construireSyntheseEnseignant(donnees?.pointages ?? []),
    [donnees],
  );

  const employeFiltre = useMemo(
    () =>
      lignesEmploye.filter(
        ligne =>
          (!filtreDate || ligne.valeurs[0] === filtreDate) &&
          correspondRecherche([ligne.valeurs[1], ligne.valeurs[14], ligne.valeurs[2], ligne.valeurs[16]], recherche),
      ),
    [lignesEmploye, filtreDate, recherche],
  );

  const blocsEnseignantFiltres = useMemo(() => {
    const blocs = decouperEnBlocs(lignesEnseignant);
    const terme = recherche.trim().toLowerCase();
    return blocs.filter(bloc => {
      const premiere = bloc[0].valeurs;
      if (filtreDate && premiere[0] !== filtreDate) return false;
      if (!terme) return true;
      return correspondRecherche(
        [...bloc.flatMap(l => [l.valeurs[2], l.valeurs[9]]), premiere[1], premiere[3], premiere[4]],
        recherche,
      );
    });
  }, [lignesEnseignant, filtreDate, recherche]);

  if (!type) return null;

  const titre = type === "employe" ? "Synthèse Employé" : "Synthèse Enseignant";
  const nbRetards = employeFiltre.filter(ligne => ligne.enRetard).length;
  const nbPaireEnseignant = blocsEnseignantFiltres.reduce((somme, bloc) => somme + bloc.length, 0);
  const nbNonMarques = blocsEnseignantFiltres.reduce(
    (somme, bloc) =>
      somme +
      bloc.filter(l => l.valeurs[5] === NON_MARQUE || l.valeurs[6] === NON_MARQUE).length,
    0,
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-2 sm:p-4 lg:p-6"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget) onFermer();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="synthese-titre"
        className="flex max-h-[94vh] w-full max-w-[1600px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-5 py-4 dark:border-gray-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <TableIcon className="size-5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />
              <h2 id="synthese-titre" className="text-lg font-bold text-gray-900 dark:text-white">
                {titre}
              </h2>
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {donnees?.site ? `Site : ${donnees.site} · ` : ""}
              {type === "employe"
                ? "Postes standards : une ligne par employé et par jour, avec retards et heures travaillées."
                : "Postes flexibles : une ligne par paire arrivée/départ, regroupée par Date et Matricule."}{" "}
              Source : pointages locaux de ce poste (badges « À valider » exclus).
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer la synthèse"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        {deuxTypes && (
          <div className="flex flex-wrap gap-2 border-b border-gray-100 px-5 pt-3 dark:border-gray-800/60">
            <button
              type="button"
              onClick={() => onChangerType("employe")}
              className={`rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold transition ${
                type === "employe"
                  ? "border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300"
                  : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
              }`}
            >
              Synthèse Employé
            </button>
            <button
              type="button"
              onClick={() => onChangerType("enseignant")}
              className={`rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold transition ${
                type === "enseignant"
                  ? "border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300"
                  : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
              }`}
            >
              Synthèse Enseignant
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-100 px-5 py-3 dark:border-gray-800">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              Date
              <input
                type="date"
                value={filtreDate}
                onChange={e => setFiltreDate(e.target.value)}
                className="mt-1 block rounded-lg border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white"
              />
            </label>
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              Rechercher (employé, matricule…)
              <input
                type="search"
                value={recherche}
                onChange={e => setRecherche(e.target.value)}
                placeholder="Nom ou matricule"
                className="mt-1 block w-56 rounded-lg border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white"
              />
            </label>
            {(filtreDate || recherche) && (
              <button
                type="button"
                onClick={() => {
                  setFiltreDate("");
                  setRecherche("");
                }}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Réinitialiser les filtres
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {type === "employe" ? (
              <>
                <span className="rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                  {employeFiltre.length} ligne(s)
                </span>
                {nbRetards > 0 && (
                  <span className="rounded-full bg-red-100 px-3 py-1 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">
                    {nbRetards} en retard
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="rounded-full bg-gray-100 px-3 py-1 font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                  {blocsEnseignantFiltres.length} bloc(s) jour · {nbPaireEnseignant} paire(s)
                </span>
                {nbNonMarques > 0 && (
                  <span className="rounded-full bg-red-100 px-3 py-1 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">
                    {nbNonMarques} horaire(s) Non-marqué
                  </span>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void charger()}
              disabled={chargement}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <RefreshIcon className={`size-3.5 ${chargement ? "animate-spin" : ""}`} aria-hidden="true" />
              Actualiser
            </button>
          </div>
        </div>

        <div className="relative flex-1 overflow-auto">
          {erreur && (
            <div className="m-5 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
              {erreur}
            </div>
          )}
          {chargement && !donnees && (
            <p className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
              Chargement des pointages…
            </p>
          )}

          {!erreur && donnees && type === "employe" && (
            <table className="w-full min-w-[1950px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-800 text-white dark:bg-gray-800">
                <tr>
                  {COLONNES_SYNTHESE_EMPLOYE.map(colonne => (
                    <th key={colonne} className="whitespace-nowrap px-3 py-2.5 font-semibold">
                      {colonne}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {employeFiltre.map(ligne => {
                  const rouges = ligne.enRetard
                    ? new Set([
                        7,
                        12,
                        ...[8, 9, 10, 11].filter(i => Number(ligne.valeurs[i]) > 0),
                      ])
                    : new Set<number>();
                  return (
                    <tr
                      key={ligne.cle}
                      className="border-b border-gray-100 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/40"
                    >
                      {ligne.valeurs.map((valeur, index) => (
                        <td
                          key={index}
                          className={`whitespace-nowrap px-3 py-2.5 ${
                            rouges.has(index)
                              ? "bg-red-100 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300"
                              : index === 7
                                ? "font-medium text-emerald-700 dark:text-emerald-400"
                                : "text-gray-700 dark:text-gray-200"
                          }`}
                        >
                          {valeur !== "" ? valeur : "—"}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {!employeFiltre.length && (
                  <tr>
                    <td colSpan={COLONNES_SYNTHESE_EMPLOYE.length} className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                      Aucune ligne de synthèse employé pour ces critères.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {!erreur && donnees && type === "enseignant" && (
            <table className="w-full min-w-[1150px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-800 text-white dark:bg-gray-800">
                <tr>
                  {COLONNES_SYNTHESE_ENSEIGNANT.map(colonne => (
                    <th key={colonne} className="whitespace-nowrap border-r border-slate-700 px-3 py-2.5 font-semibold last:border-r-0 dark:border-gray-700">
                      {colonne}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {blocsEnseignantFiltres.map((bloc, indexBloc) => (
                  <Fragment key={`${bloc[0].cleJour}-${indexBloc}`}>
                    {bloc.map(ligne => {
                      const fondBloc =
                        indexBloc % 2 === 0
                          ? "bg-white dark:bg-gray-900"
                          : "bg-sky-50/50 dark:bg-gray-800/30";
                      return (
                        <tr key={ligne.id} className={`${fondBloc} border-b border-gray-100 dark:border-gray-800`}>
                          {ligne.valeurs.map((valeur, indexCell) => {
                            const estFusionnee = (
                              COLONNES_FUSIONNEES_ENSEIGNANT as readonly number[]
                            ).includes(indexCell);
                            if (estFusionnee && !ligne.premierDuBloc) return null;

                            const rouge =
                              (indexCell === 5 || indexCell === 6) && valeur === NON_MARQUE ||
                              (indexCell === 5 && ligne.surlignerArrivee) ||
                              (indexCell === 6 && ligne.surlignerDepart);

                            const texte =
                              indexCell === 0
                                ? dateAffichee(valeur)
                                : valeur !== ""
                                  ? valeur
                                  : "—";

                            return (
                              <td
                                key={indexCell}
                                rowSpan={estFusionnee ? ligne.tailleBloc : undefined}
                                className={`${estFusionnee ? "border-r border-gray-200 align-middle dark:border-gray-700" : ""} whitespace-nowrap px-3 py-2.5 ${
                                  rouge
                                    ? "bg-red-100 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300"
                                    : estFusionnee
                                      ? "font-medium text-gray-800 dark:text-gray-100"
                                      : "text-gray-700 dark:text-gray-200"
                                }`}
                              >
                                {texte}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
                {!blocsEnseignantFiltres.length && (
                  <tr>
                    <td colSpan={COLONNES_SYNTHESE_ENSEIGNANT.length} className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                      Aucune ligne de synthèse enseignant pour ces critères.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-5 py-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
          <span>
            {type === "enseignant"
              ? "Colonnes fusionnées verticalement par bloc Date + Matricule (comme A:E et I dans Google Sheets). « Non-marqué » signale un horaire manquant."
              : "Un fond rouge signale un retard ou une anomalie d'horaire (arrivée, pause, reprise ou départ), identique à l'onglet Google Sheets."}
          </span>
          <button
            type="button"
            onClick={onFermer}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
