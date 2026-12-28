import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import SyntheseDialog from "../../components/common/SyntheseDialog";
import ValidationPointageDialog from "../../components/common/ValidationPointageDialog";
import { useToast } from "../../context/toast";
import { CloseLineIcon, DownloadIcon, TableIcon, TimeIcon } from "../../icons";
import { listerPointages, type Pointage } from "../../lib/employes";
import { exporterPointagesXlsx } from "../../lib/export";
import { modesSyntheseDisponibles, type TypeSynthese } from "../../lib/synthese";
import { chargerDonneesSyntheseLocale } from "../../lib/syntheseLocale";
import { compterValidationsEnAttente, synchroniserMaintenant } from "../../lib/sync";

function dateFr(valeur: string | null) {
  if (!valeur) return "—";
  const date = new Date(valeur);
  return Number.isNaN(date.getTime()) ? valeur : date.toLocaleString("fr-FR");
}

function heureFr(valeur: string) {
  const date = new Date(valeur);
  return Number.isNaN(date.getTime())
    ? valeur
    : date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function jourLocal(valeur: string) {
  const date = new Date(valeur);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function jourFr(valeur: string) {
  const date = new Date(valeur);
  return Number.isNaN(date.getTime()) ? valeur : date.toLocaleDateString("fr-FR");
}

interface PaireFlexible {
  employe: string;
  arrivee: Pointage;
  depart: Pointage | null;
}

/**
 * Regroupe les pointages flexibles par employé et par jour, puis apparie chaque
 * arrivée avec le départ qui la suit. Une arrivée sans départ — ou suivie d'une
 * nouvelle arrivée — reste sans fin : elle est affichée « Non-marqué ».
 */
function pairesFlexibles(pointages: Pointage[]): PaireFlexible[] {
  const groupes = new Map<string, Pointage[]>();
  for (const pointage of pointages) {
    if (pointage.poste_mode !== "flexible") continue;
    if (pointage.type !== "arrivee" && pointage.type !== "depart") continue;
    const identite = pointage.matricule?.trim() || `${pointage.prenom} ${pointage.nom}`.trim();
    const cle = `${identite}|${jourLocal(pointage.detected_at)}`;
    const liste = groupes.get(cle) ?? [];
    liste.push(pointage);
    groupes.set(cle, liste);
  }

  const paires: PaireFlexible[] = [];
  for (const liste of groupes.values()) {
    liste.sort((a, b) => a.detected_at.localeCompare(b.detected_at));
    let ouverte: Pointage | null = null;
    const fermer = (depart: Pointage | null) => {
      if (!ouverte) return;
      paires.push({
        employe: `${ouverte.prenom} ${ouverte.nom}`.trim(),
        arrivee: ouverte,
        depart,
      });
    };
    for (const pointage of liste) {
      if (pointage.type === "arrivee") {
        /* Une nouvelle arrivée alors qu'une précédente est encore ouverte :
           la précédente est clôturée sans heure de fin. */
        fermer(null);
        ouverte = pointage;
      } else if (ouverte) {
        fermer(pointage);
        ouverte = null;
      }
    }
    fermer(null);
  }
  paires.sort((a, b) => b.arrivee.detected_at.localeCompare(a.arrivee.detected_at));
  return paires;
}

/** Consultation des pointages déjà enregistrés sur ce poste. */
export default function Pointages() {
  const toast = useToast();
  const [pointages, setPointages] = useState<Pointage[]>([]);
  const [decisionsEnAttente, setDecisionsEnAttente] = useState(0);
  const [occupe, setOccupe] = useState(false);
  const [pointageAValider, setPointageAValider] = useState<Pointage | null>(null);
  const [limiteFlexibles, setLimiteFlexibles] = useState(5);
  const [limiteGlobales, setLimiteGlobales] = useState(10);
  const [syntheseOuverte, setSyntheseOuverte] = useState<TypeSynthese | null>(null);
  const [deuxTypesSynthese, setDeuxTypesSynthese] = useState(false);
  const [choixSyntheseOuvert, setChoixSyntheseOuvert] = useState(false);
  const [chargementSynthese, setChargementSynthese] = useState(false);

  const actualiser = useCallback(() => {
    Promise.all([listerPointages(), compterValidationsEnAttente()])
      .then(([lignes, decisions]) => {
        setPointages(lignes);
        setDecisionsEnAttente(decisions);
      })
      .catch(e => toast.erreur(e instanceof Error ? e.message : String(e)));
  }, [toast]);

  useEffect(() => {
    actualiser();
    /* Rafraîchit les compteurs dès qu'une synchronisation (ou une décision) a
       modifié la file locale. */
    const auChangement = () => actualiser();
    window.addEventListener("rhcl:file-change", auChangement);
    return () => window.removeEventListener("rhcl:file-change", auChangement);
  }, [actualiser]);

  async function synchroniser() {
    setOccupe(true);
    try {
      const resultat = await synchroniserMaintenant({ declencheur: "administration" });
      if (/impossible|erreur|refus/i.test(resultat.message)) toast.erreur(resultat.message);
      else if (/en attente|retard/i.test(resultat.message)) toast.attention(resultat.message);
      else toast.succes(resultat.message);
      actualiser();
    } finally {
      setOccupe(false);
    }
  }

  async function exporter() {
    setOccupe(true);
    try {
      const resultat = await exporterPointagesXlsx();
      toast.succes(resultat.message);
    } catch {
      toast.erreur("L'export n'a pas pu être créé. Réessayez.");
    } finally {
      setOccupe(false);
    }
  }

  /**
   * « Voir la synthèse » : popup de choix uniquement si le site possède réellement
   * les deux types de synthèse (standard et flexible). Sinon ouverture directe.
   */
  async function ouvrirSynthese() {
    if (chargementSynthese) return;
    setChargementSynthese(true);
    try {
      const donnees = await chargerDonneesSyntheseLocale();
      const { standard, flexible } = modesSyntheseDisponibles(
        donnees.pointages,
        donnees.modesPostesActifs,
      );
      const deux = standard && flexible;
      setDeuxTypesSynthese(deux);
      if (deux) {
        setChoixSyntheseOuvert(true);
      } else if (flexible || (!standard && donnees.typeSociete === "universite")) {
        setSyntheseOuverte("enseignant");
      } else {
        setSyntheseOuverte("employe");
      }
    } catch (e) {
      toast.erreur(e instanceof Error ? e.message : String(e));
    } finally {
      setChargementSynthese(false);
    }
  }

  const nombreAValider = pointages.filter(
    pointage => pointage.statut_validation === "a_valider",
  ).length;
  const paires = pairesFlexibles(pointages);
  const pairesAffichees = paires.slice(0, limiteFlexibles);
  const pointagesAffiches = pointages.slice(0, limiteGlobales);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Pointages locaux</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Les 100 derniers pointages enregistrés sur ce poste (10 à la fois), y compris hors
            ligne, et tous les pointages badge à valider. Les décisions Admin sont appliquées
            immédiatement puis
            transmises au Google Sheet dès que la connexion le permet.
            {nombreAValider > 0 && (
              <span className="ml-1 font-semibold text-amber-600 dark:text-amber-400">
                {nombreAValider} pointage(s) badge à valider.
              </span>
            )}
            {decisionsEnAttente > 0 && (
              <span className="ml-1 font-semibold text-sky-600 dark:text-sky-400">
                {decisionsEnAttente} décision(s) Admin en attente d'envoi.
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void ouvrirSynthese()}
            disabled={chargementSynthese}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <TableIcon className="size-4" aria-hidden="true" />
            {chargementSynthese ? "Ouverture…" : "Voir la synthèse"}
          </button>
          <button
            type="button"
            onClick={synchroniser}
            disabled={occupe}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {occupe ? "Synchronisation…" : "Synchroniser maintenant"}
          </button>
          <button
            type="button"
            onClick={exporter}
            disabled={occupe}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
          >
            <DownloadIcon className="size-4" aria-hidden="true" />
            Exporter les pointages (.xlsx)
          </button>
        </div>
      </header>

      {paires.length > 0 && (
        <section className="rounded-2xl bg-white shadow-sm dark:bg-gray-900">
          <h2 className="px-5 pt-5 font-semibold text-gray-900 dark:text-white">
            Pointages flexibles (arrivée / départ)
          </h2>
          <p className="mt-1 px-5 text-xs text-gray-500 dark:text-gray-400">
            Une ligne par arrivée, 5 à la fois (les plus récentes d'abord). Un départ non
            enregistré, ou remplacé par une nouvelle arrivée, apparaît « Non-marqué » en rouge.
          </p>
          <div className="overflow-x-auto">
            <table className="mt-3 w-full min-w-[700px] text-left text-sm">
              <thead className="border-b border-gray-200 text-xs uppercase text-gray-500 dark:border-gray-800 dark:text-gray-400">
                <tr>
                  <th className="px-5 py-3">Jour</th>
                  <th className="px-5 py-3">Employé</th>
                  <th className="px-5 py-3">Arrivée</th>
                  <th className="px-5 py-3">Départ</th>
                  <th className="px-5 py-3">Synchronisation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {pairesAffichees.map(paire => (
                  <tr key={paire.arrivee.id} className="text-gray-700 dark:text-gray-200">
                    <td className="px-5 py-3">{jourFr(paire.arrivee.detected_at)}</td>
                    <td className="px-5 py-3">{paire.employe}</td>
                    <td className="px-5 py-3">{heureFr(paire.arrivee.detected_at)}</td>
                    <td
                      className={
                        paire.depart
                          ? "px-5 py-3"
                          : "px-5 py-3 font-semibold text-red-600 dark:text-red-400"
                      }
                    >
                      {paire.depart ? heureFr(paire.depart.detected_at) : "Non-marqué"}
                    </td>
                    <td className="px-5 py-3 text-xs">
                      <span
                        className={
                          (paire.depart ?? paire.arrivee).statut_sync === "sync"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : (paire.depart ?? paire.arrivee).statut_sync === "erreur"
                              ? "text-red-600 dark:text-red-400"
                              : "text-amber-600 dark:text-amber-400"
                        }
                      >
                        {(paire.depart ?? paire.arrivee).statut_sync}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {limiteFlexibles < paires.length && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-5 py-3 dark:border-gray-800">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {pairesAffichees.length} sur {paires.length} affichées
              </span>
              <button
                type="button"
                onClick={() => setLimiteFlexibles(valeur => valeur + 5)}
                className="rounded-lg border border-gray-300 px-4 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Voir plus (5)
              </button>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl bg-white shadow-sm dark:bg-gray-900">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="border-b border-gray-200 text-xs uppercase text-gray-500 dark:border-gray-800 dark:text-gray-400">
              <tr>
                <th className="px-5 py-3">Horodatage</th>
                <th className="px-5 py-3">Employé</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Méthode</th>
                <th className="px-5 py-3">Identité</th>
                <th className="px-5 py-3">Validation</th>
                <th className="px-5 py-3">Synchronisation</th>
                <th className="px-5 py-3">Ligne Sheet</th>
                <th className="px-5 py-3">ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {pointagesAffiches.map(pointage => (
                <tr key={pointage.id} className="text-gray-700 dark:text-gray-200">
                  <td className="px-5 py-3">{dateFr(pointage.detected_at)}</td>
                  <td className="px-5 py-3">
                    {pointage.prenom} {pointage.nom}
                  </td>
                  <td className="px-5 py-3">{pointage.type}</td>
                  <td className="px-5 py-3">{pointage.methode}</td>
                  <td className="px-5 py-3">{pointage.identite || "—"}</td>
                  <td className="px-5 py-3">
                    {pointage.statut_validation === "a_valider" ? (
                      <div className="flex flex-col items-start gap-2">
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                          À valider
                        </span>
                        <button
                          type="button"
                          onClick={() => setPointageAValider(pointage)}
                          className="text-xs text-brand-600 hover:underline dark:text-brand-400"
                        >
                          Comparer les photos
                        </button>
                      </div>
                    ) : pointage.statut_validation === "valide" ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                        Validé
                      </span>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <span
                      className={
                        pointage.statut_sync === "sync"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : pointage.statut_sync === "erreur"
                            ? "text-red-600 dark:text-red-400"
                            : "text-amber-600 dark:text-amber-400"
                      }
                    >
                      {pointage.statut_sync}
                    </span>
                    {pointage.synced_at && (
                      <span className="mt-1 block text-xs text-gray-400">{dateFr(pointage.synced_at)}</span>
                    )}
                    {pointage.dernier_erreur && (
                      <span className="mt-1 block text-xs text-red-500">{pointage.dernier_erreur}</span>
                    )}
                  </td>
                  <td className="px-5 py-3">{pointage.sheet_ligne_id ?? "—"}</td>
                  <td className="px-5 py-3 font-mono text-xs">{pointage.id}</td>
                </tr>
              ))}
              {!pointages.length && (
                <tr>
                  <td colSpan={9} className="px-5 py-8 text-center text-gray-500 dark:text-gray-400">
                    Aucun pointage enregistré pour le moment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {limiteGlobales < pointages.length && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-5 py-3 dark:border-gray-800">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {pointagesAffiches.length} sur {pointages.length} affichés
            </span>
            <button
              type="button"
              onClick={() => setLimiteGlobales(valeur => valeur + 10)}
              className="rounded-lg border border-gray-300 px-4 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              Voir plus (10)
            </button>
          </div>
        )}
      </section>

      <ValidationPointageDialog
        pointage={pointageAValider}
        onFermer={() => setPointageAValider(null)}
        onTermine={message => {
          toast.succes(message);
          actualiser();
        }}
      />

      <ChoixSyntheseDialog
        ouvert={choixSyntheseOuvert}
        onFermer={() => setChoixSyntheseOuvert(false)}
        onChoisir={type => {
          setChoixSyntheseOuvert(false);
          setSyntheseOuverte(type);
        }}
      />

      <SyntheseDialog
        type={syntheseOuverte}
        deuxTypes={deuxTypesSynthese}
        onChangerType={type => setSyntheseOuverte(type)}
        onFermer={() => setSyntheseOuverte(null)}
      />
    </div>
  );
}

interface PropsChoixSynthese {
  ouvert: boolean;
  onChoisir: (type: TypeSynthese) => void;
  onFermer: () => void;
}

/** Popup de choix affiché uniquement lorsque le site possède les deux types. */
function ChoixSyntheseDialog({ ouvert, onChoisir, onFermer }: PropsChoixSynthese) {
  const boutonEmploye = useRef<HTMLButtonElement>(null);
  const fermerRef = useRef(onFermer);
  fermerRef.current = onFermer;

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") fermerRef.current();
    };
    document.addEventListener("keydown", gererTouche);
    boutonEmploye.current?.focus();
    return () => document.removeEventListener("keydown", gererTouche);
  }, [ouvert]);

  if (!ouvert) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[96] flex items-center justify-center bg-black/60 p-4"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget) onFermer();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="choix-synthese-titre"
        className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="choix-synthese-titre" className="text-lg font-semibold text-gray-900 dark:text-white">
              Quelle synthèse afficher ?
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Ce site possède les deux types de postes (standard et flexible). Choisissez la
              synthèse à consulter.
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button
            ref={boutonEmploye}
            type="button"
            onClick={() => onChoisir("employe")}
            className="flex flex-col items-start rounded-xl border-2 border-gray-200 p-4 text-left transition hover:border-brand-500 hover:bg-brand-50/40 dark:border-gray-700 dark:hover:border-brand-400 dark:hover:bg-brand-950/20"
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              <TableIcon className="size-5" aria-hidden="true" />
            </span>
            <span className="mt-3 text-base font-semibold text-gray-900 dark:text-white">
              Synthèse employé
            </span>
            <span className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              Postes standards : arrivée, pause, reprise, départ, retards et heures travaillées.
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChoisir("enseignant")}
            className="flex flex-col items-start rounded-xl border-2 border-gray-200 p-4 text-left transition hover:border-brand-500 hover:bg-brand-50/40 dark:border-gray-700 dark:hover:border-brand-400 dark:hover:bg-brand-950/20"
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <TimeIcon className="size-5" aria-hidden="true" />
            </span>
            <span className="mt-3 text-base font-semibold text-gray-900 dark:text-white">
              Synthèse enseignant
            </span>
            <span className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              Postes flexibles : paires arrivée/départ, total par ligne et total par journée.
            </span>
          </button>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onFermer}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            Annuler
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
