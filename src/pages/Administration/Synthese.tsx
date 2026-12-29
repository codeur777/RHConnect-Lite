import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import PageMeta from "../../components/common/PageMeta";
import { AngleLeftIcon, RefreshIcon, TableIcon } from "../../icons";
import {
  COLONNES_FUSIONNEES_ENSEIGNANT,
  COLONNES_SYNTHESE_EMPLOYE,
  COLONNES_SYNTHESE_ENSEIGNANT,
  NON_MARQUE,
  construireSyntheseEmploye,
  construireSyntheseEnseignant,
  modesSyntheseDisponibles,
  type LigneSyntheseEnseignant,
  type TypeSynthese,
} from "../../lib/synthese";
import { chargerDonneesSyntheseLocale, type DonneesSyntheseLocale } from "../../lib/syntheseLocale";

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

function estTypeSynthese(valeur: string | null): valeur is TypeSynthese {
  return valeur === "employe" || valeur === "enseignant";
}

/**
 * Page dédiée aux onglets « Synthèse Employé » (17 colonnes) et « Synthèse
 * Enseignant » (10 colonnes A:J, colonnes A:E et I fusionnées par bloc Date +
 * Matricule via rowSpan, « Non-marqué » en rouge).
 */
export default function Synthese() {
  const [parametres, setParametres] = useSearchParams();
  const typeParam = parametres.get("type");

  const [donnees, setDonnees] = useState<DonneesSyntheseLocale | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState("");
  const [filtreDate, setFiltreDate] = useState("");
  const [recherche, setRecherche] = useState("");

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
    void charger();
    const rafraichir = () => void charger();
    window.addEventListener("rhcl:file-change", rafraichir);
    return () => window.removeEventListener("rhcl:file-change", rafraichir);
  }, [charger]);

  const { deuxTypes, modeUnique } = useMemo(() => {
    if (!donnees) return { deuxTypes: false, modeUnique: null };
    const { standard, flexible } = modesSyntheseDisponibles(
      donnees.pointages,
      donnees.modesPostesActifs,
    );
    const unique: TypeSynthese =
      flexible || (!standard && donnees.typeSociete === "universite")
        ? "enseignant"
        : "employe";
    return { deuxTypes: standard && flexible, modeUnique: unique };
  }, [donnees]);

  const type: TypeSynthese =
    modeUnique && !deuxTypes
      ? modeUnique
      : estTypeSynthese(typeParam)
        ? typeParam
        : modeUnique ?? "employe";

  /* Arrivée directe sur /synthese sans type valide (ou sur un type absent de ce
     site) : l'URL est alignée sur la synthèse réellement affichée. */
  useEffect(() => {
    if (!donnees) return;
    if (typeParam !== type) setParametres({ type }, { replace: true });
  }, [typeParam, type, donnees, setParametres]);

  const changerType = (nouveau: TypeSynthese) => {
    setParametres({ type: nouveau }, { replace: true });
  };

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

  const titre = type === "employe" ? "Synthèse Employé" : "Synthèse Enseignant";
  const nbRetards = employeFiltre.filter(ligne => ligne.enRetard).length;
  const nbPaireEnseignant = blocsEnseignantFiltres.reduce((somme, bloc) => somme + bloc.length, 0);
  const nbNonMarques = blocsEnseignantFiltres.reduce(
    (somme, bloc) =>
      somme +
      bloc.filter(l => l.valeurs[5] === NON_MARQUE || l.valeurs[6] === NON_MARQUE).length,
    0,
  );

  return (
    <div className="space-y-5">
      <PageMeta title="Synthèse | RHConnect Lite" description="Synthèse Employé et Enseignant des pointages locaux." />

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <TableIcon className="size-6 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{titre}</h1>
          </div>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {donnees?.site ? `Site : ${donnees.site} · ` : ""}
            {type === "employe"
              ? "Postes standards : une ligne par employé et par jour, avec retards et heures travaillées."
              : "Postes flexibles : une ligne par paire arrivée/départ, regroupée par Date et Matricule."}{" "}
            Source : pointages locaux de ce poste (badges « À valider » exclus).
          </p>
        </div>
        <Link
          to="/pointages"
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <AngleLeftIcon className="size-4" aria-hidden="true" />
          Retour aux pointages
        </Link>
      </header>

      <section className="overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-gray-900">
        {deuxTypes && (
          <div className="flex flex-wrap gap-2 border-b border-gray-100 px-5 pt-3 dark:border-gray-800/60">
            <button
              type="button"
              onClick={() => changerType("employe")}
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
              onClick={() => changerType("enseignant")}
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

        <div className="overflow-x-auto">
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

        <div className="border-t border-gray-200 px-5 py-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
          {type === "enseignant"
            ? "Colonnes fusionnées verticalement par bloc Date + Matricule (comme A:E et I dans Google Sheets). « Non-marqué » signale un horaire manquant."
            : "Un fond rouge signale un retard ou une anomalie d'horaire (arrivée, pause, reprise ou départ), identique à l'onglet Google Sheets."}
        </div>
      </section>
    </div>
  );
}
