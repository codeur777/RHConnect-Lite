import { useCallback, useEffect, useMemo, useState } from "react";
import type { ApexOptions } from "apexcharts";
import Chart from "react-apexcharts";
import { RefreshIcon, TimeIcon } from "../../icons";
import { useToast } from "../../context/toast";
import {
  chargerMetriques,
  PERIODES,
  type Metriques,
  type Periode,
} from "../../lib/metriques";

function Carte({
  titre,
  valeur,
  detail,
  accent,
}: {
  titre: string;
  valeur: string;
  detail: string;
  accent: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900 xl:p-3 2xl:p-4">
      <p className="text-sm font-medium leading-tight text-gray-500 dark:text-gray-400 xl:text-xs 2xl:text-sm">
        {titre}
      </p>
      <p className={`mt-2 text-3xl font-bold leading-none ${accent} xl:mt-1 xl:text-2xl 2xl:text-3xl`}>
        {valeur}
      </p>
      <p
        className="mt-1 text-xs leading-4 text-gray-500 dark:text-gray-400 xl:mt-0.5 xl:line-clamp-3 xl:text-[11px] 2xl:text-xs"
        title={detail}
      >
        {detail}
      </p>
    </div>
  );
}

/** Tableau de bord alimenté uniquement par les pointages enregistrés localement. */
export default function TableauBord() {
  const toast = useToast();
  const [periode, setPeriode] = useState<Periode>("jour");
  const [metriques, setMetriques] = useState<Metriques | null>(null);
  const [charge, setCharge] = useState(true);

  const actualiser = useCallback(async () => {
    setCharge(true);
    try {
      setMetriques(await chargerMetriques(periode));
    } catch (erreur) {
      toast.erreur(`Métriques indisponibles : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    } finally {
      setCharge(false);
    }
  }, [periode, toast]);

  useEffect(() => {
    actualiser();
  }, [actualiser]);

  const optionsActivite: ApexOptions = useMemo(
    () => ({
      chart: { type: "bar", stacked: true, toolbar: { show: false }, fontFamily: "inherit" },
      colors: ["#10b981", "#f59e0b", "#0284c7", "#475569"],
      plotOptions: { bar: { horizontal: false, columnWidth: "55%", borderRadius: 3 } },
      dataLabels: { enabled: false },
      legend: { position: "top", horizontalAlign: "right" },
      xaxis: { categories: metriques?.series.map(item => item.libelle) ?? [] },
      yaxis: { labels: { formatter: valeur => Math.round(Number(valeur)).toString() } },
      grid: { borderColor: "#e5e7eb", strokeDashArray: 4 },
      tooltip: { shared: true, intersect: false },
      noData: { text: "Aucun pointage sur cette période" },
    }),
    [metriques],
  );

  const seriesActivite = useMemo(
    () => [
      { name: "Arrivées", data: metriques?.series.map(item => item.arrivees) ?? [] },
      { name: "Pauses", data: metriques?.series.map(item => item.pauses) ?? [] },
      { name: "Reprises", data: metriques?.series.map(item => item.reprises) ?? [] },
      { name: "Départs", data: metriques?.series.map(item => item.departs) ?? [] },
    ],
    [metriques],
  );

  const optionsMethodes: ApexOptions = useMemo(
    () => ({
      labels: ["Visage", "Empreinte", "Badge"],
      colors: ["#4f46e5", "#0ea5e9", "#f59e0b"],
      legend: { position: "bottom" },
      dataLabels: { enabled: true, formatter: valeur => `${Math.round(Number(valeur))} %` },
      plotOptions: { pie: { donut: { labels: { show: true } } } },
      noData: { text: "Aucun pointage" },
    }),
    [],
  );

  const seriesMethodes = useMemo(
    () => [
      metriques?.methodes.visage ?? 0,
      metriques?.methodes.empreinte ?? 0,
      metriques?.methodes.badge ?? 0,
    ],
    [metriques],
  );

  const periodeActive = PERIODES.find(item => item.cle === periode) ?? PERIODES[0];
  const debutFr = metriques
    ? new Date(metriques.debut).toLocaleDateString("fr-FR")
    : "";
  const finFr = metriques ? new Date(metriques.fin).toLocaleDateString("fr-FR") : "";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Tableau de bord</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Présence réelle enregistrée sur ce poste · {debutFr} — {finFr}
          </p>
        </div>
        <button
          type="button"
          onClick={actualiser}
          disabled={charge}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:hover:bg-gray-800"
        >
          <RefreshIcon className="size-4" aria-hidden="true" />
          {charge ? "Actualisation…" : "Actualiser"}
        </button>
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Période du tableau de bord">
        {PERIODES.map(item => (
          <button
            key={item.cle}
            type="button"
            onClick={() => setPeriode(item.cle)}
            aria-pressed={periode === item.cle}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              periode === item.cle
                ? "bg-indigo-600 text-white"
                : "border border-gray-300 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            }`}
          >
            {item.libelle}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6 2xl:grid-cols-6">
        <Carte
          titre="Présents maintenant"
          valeur={String(metriques?.presents ?? 0)}
          detail={`${metriques?.effectif ?? 0} employé(s) actif(s) · ${metriques?.nonPointes ?? 0} sans pointage du jour`}
          accent="text-emerald-600 dark:text-emerald-400"
        />
        <Carte
          titre="En pause"
          valeur={String(metriques?.enPause ?? 0)}
          detail={`${metriques?.partis ?? 0} départ(s) enregistré(s) aujourd'hui`}
          accent="text-amber-600 dark:text-amber-400"
        />
        <Carte
          titre="Retards aujourd'hui"
          valeur={String(metriques?.retardsAujourdhui ?? 0)}
          detail={`${metriques?.arriveesAujourdhui ?? 0} arrivée(s) aujourd'hui`}
          accent="text-red-600 dark:text-red-400"
        />
        <Carte
          titre="Pointages sur la période"
          valeur={String(metriques?.totalPointages ?? 0)}
          detail={periodeActive.libelle}
          accent="text-indigo-600 dark:text-indigo-400"
        />
        <Carte
          titre="Ponctualité"
          valeur={`${metriques?.ponctualite ?? 100} %`}
          detail="Arrivées et reprises dans l'horaire du poste"
          accent="text-sky-600 dark:text-sky-400"
        />
        <Carte
          titre="Méthodes utilisées"
          valeur={`${metriques?.methodes.visage ?? 0} / ${metriques?.methodes.empreinte ?? 0} / ${metriques?.methodes.badge ?? 0}`}
          detail="Visage / empreinte / badge sur la période"
          accent="text-gray-900 dark:text-white"
        />
      </div>

      <section className="rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900">
        <h2 className="font-semibold text-gray-900 dark:text-white">Activité par {periodeActive.granularite === "jour" ? "jour" : "mois"}</h2>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Chaque barre correspond à des pointages réellement enregistrés dans la base locale.
        </p>
        <div className="mt-4">
          <Chart options={optionsActivite} series={seriesActivite} type="bar" height={300} />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900">
          <h2 className="font-semibold text-gray-900 dark:text-white">Méthodes biométriques</h2>
          <Chart options={optionsMethodes} series={seriesMethodes} type="donut" height={260} />
        </section>

        <section className="rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900 lg:col-span-2">
          <h2 className="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
            <TimeIcon className="size-4" aria-hidden="true" />
            Derniers retards constatés
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="border-b border-gray-200 text-xs uppercase text-gray-500 dark:border-gray-800 dark:text-gray-400">
                <tr>
                  <th className="py-2"> Employé</th>
                  <th className="py-2">Action</th>
                  <th className="py-2">Heure</th>
                  <th className="py-2">Attendu</th>
                  <th className="py-2">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {metriques?.retards.map((retard, index) => (
                  <tr key={`${retard.date}-${retard.heure}-${index}`} className="text-gray-700 dark:text-gray-200">
                    <td className="py-2">
                      {retard.prenom} {retard.nom}
                    </td>
                    <td className="py-2">{retard.type === "arrivee" ? "Arrivée" : "Reprise"}</td>
                    <td className="py-2 font-semibold text-red-600 dark:text-red-400">{retard.heure}</td>
                    <td className="py-2">{retard.attendu}</td>
                    <td className="py-2">{retard.date}</td>
                  </tr>
                ))}
                {!metriques?.retards.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-gray-500 dark:text-gray-400">
                      Aucun retard enregistré sur cette période.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
