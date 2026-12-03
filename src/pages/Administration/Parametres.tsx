import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import ParametresGate from "../../components/pointage/ParametresGate";
import { useToast } from "../../context/toast";
import { ChevronLeftIcon, DownloadIcon } from "../../icons";
import { reinitialiserBiometrie, listerEtatsBiometries } from "../../lib/biometrie";
import { exporterBase, importerBase, query } from "../../lib/db";
import {
  enregistrerConfigurationAgent,
  lireConfigurationAgent,
  testerAgent,
  type EtatAgent,
} from "../../lib/empreinte";
import { exporterPointagesXlsx } from "../../lib/export";
import { reinitialiserJetonInstallation } from "../../lib/installation";
import {
  activerSauvegardeAuto,
  configurerDossierSauvegarde,
  copierSauvegardeMaintenant,
  definirHeureSauvegarde,
  lireEtatSauvegardeAuto,
  surChangementSauvegardeAuto,
  type EtatSauvegardeAuto,
} from "../../lib/sauvegardeAuto";
import { etatSynchronisation, synchroniserMaintenant } from "../../lib/sync";

interface EmployeLigne {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  matricule: string | null;
  statut_biometrie: string;
  visage_enregistre: number;
  empreinte_enregistre: number;
  visage_lisible: number;
  empreinte_lisible: number;
  poste_libelle: string | null;
}

interface ConfigurationLigne {
  spreadsheet_id: string;
  sheet_name: string;
  type_appareil: string;
}

interface JournalLigne {
  id: string;
  action: string;
  cible: string;
  detail: string;
  date: string;
}

type EtatSync = Awaited<ReturnType<typeof etatSynchronisation>>;

/** Page Admin dédiée, protégée par le gate email + mot de passe du poste. */
export default function Parametres() {
  const toast = useToast();
  const [autorise, setAutorise] = useState(false);
  const [configuration, setConfiguration] = useState<ConfigurationLigne | null>(null);
  const [employes, setEmployes] = useState<EmployeLigne[]>([]);
  const [urlAgent, setUrlAgent] = useState(() => lireConfigurationAgent().url);
  const [jetonAgent, setJetonAgent] = useState(() => lireConfigurationAgent().token);
  const [etatAgent, setEtatAgent] = useState<EtatAgent | null>(null);
  const [etatSync, setEtatSync] = useState<EtatSync | null>(null);
  const [journal, setJournal] = useState<JournalLigne[]>([]);
  const [occupeSync, setOccupeSync] = useState(false);
  const [employeAReinitialiser, setEmployeAReinitialiser] = useState<EmployeLigne | null>(null);
  const [baseARestaurer, setBaseARestaurer] = useState<File | null>(null);
  const [sauvegardeAuto, setSauvegardeAuto] = useState<EtatSauvegardeAuto | null>(null);
  const [occupeSauvegardeAuto, setOccupeSauvegardeAuto] = useState(false);
  const champBase = useRef<HTMLInputElement>(null);

  function notifier(texte: string) {
    if (/impossible|erreur|refus|échec|invalide/i.test(texte)) toast.erreur(texte);
    else if (/attention|ancien|invalider|remettez/i.test(texte)) toast.attention(texte);
    else toast.succes(texte);
  }

  async function actualiser() {
    const [configs, lignes, etatsBiometrie, synchronisation, journalLocal] = await Promise.all([
      query<ConfigurationLigne>(
        "SELECT spreadsheet_id, sheet_name, type_appareil FROM configuration LIMIT 1",
      ),
      query<EmployeLigne>(
        `SELECT u.id, u.nom, u.prenom, u.email, u.matricule, u.statut_biometrie,
                CASE WHEN EXISTS (
                  SELECT 1 FROM biometries bv
                   WHERE bv.utilisateur_id = u.id AND bv.type = 'visage'
                ) THEN 1 ELSE 0 END AS visage_enregistre,
                CASE WHEN EXISTS (
                  SELECT 1 FROM biometries be
                   WHERE be.utilisateur_id = u.id AND be.type = 'empreinte'
                ) THEN 1 ELSE 0 END AS empreinte_enregistre,
                p.libelle AS poste_libelle
           FROM utilisateurs u
           LEFT JOIN postes p ON p.id = u.poste_id
          WHERE u.role = 'employe'
          ORDER BY u.nom, u.prenom`,
      ),
      listerEtatsBiometries(),
      etatSynchronisation(),
      query<JournalLigne>("SELECT id, action, cible, detail, date FROM journal ORDER BY date DESC LIMIT 20"),
    ]);
    setConfiguration(configs[0] ?? null);
    setEmployes(
      lignes.map(employe => ({
        ...employe,
        visage_lisible: etatsBiometrie[employe.id]?.visageLisible ? 1 : 0,
        empreinte_lisible: etatsBiometrie[employe.id]?.empreinteLisible ? 1 : 0,
      })),
    );
    setEtatSync(synchronisation);
    setJournal(journalLocal);
  }

  useEffect(() => {
    if (!autorise) return;
    actualiser().catch(erreur => toast.erreur(String(erreur)));
  }, [autorise, toast]);

  const actualiserSauvegarde = useCallback(async () => {
    setSauvegardeAuto(await lireEtatSauvegardeAuto());
  }, []);

  useEffect(() => {
    if (!autorise) return;
    void actualiserSauvegarde();
    return surChangementSauvegardeAuto(() => void actualiserSauvegarde());
  }, [autorise, actualiserSauvegarde]);

  function enregistrerAgent() {
    try {
      enregistrerConfigurationAgent(urlAgent, jetonAgent);
      notifier("Configuration de l'agent enregistrée sur ce poste.");
    } catch (erreur) {
      toast.erreur(String(erreur));
    }
  }

  async function tester() {
    toast.attention("Test de l'agent en cours…");
    const etat = await testerAgent();
    setEtatAgent(etat);
    notifier(etat.message || "Test de l'agent terminé.");
  }

  async function reinitialiser() {
    const employe = employeAReinitialiser;
    if (!employe) return;
    try {
      await reinitialiserBiometrie(employe.id);
      notifier(
        `Biométrie de ${employe.prenom} ${employe.nom} supprimée. Un nouvel enrôlement peut être fait depuis la liste des employés.`,
      );
      await actualiser();
    } catch (erreur) {
      toast.erreur(String(erreur));
    } finally {
      setEmployeAReinitialiser(null);
    }
  }

  async function synchroniser() {
    setOccupeSync(true);
    try {
      const resultat = await synchroniserMaintenant({ declencheur: "parametres" });
      notifier(resultat.message);
      await actualiser();
    } finally {
      setOccupeSync(false);
    }
  }

  async function exporterExcel() {
    try {
      const resultat = await exporterPointagesXlsx();
      notifier(resultat.message);
    } catch (erreur) {
      toast.erreur(`Export impossible : ${String(erreur)}`);
    }
  }

  async function sauvegarderBase() {
    try {
      const octets = await exporterBase();
      const url = URL.createObjectURL(new Blob([octets], { type: "application/x-sqlite3" }));
      const lien = document.createElement("a");
      lien.href = url;
      lien.download = `presence-local-${new Date().toISOString().slice(0, 10)}.db`;
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notifier("Sauvegarde de presence-local.db téléchargée.");
    } catch (erreur) {
      toast.erreur(`Sauvegarde impossible : ${String(erreur)}`);
    }
  }

  async function choisirDossierSauvegarde() {
    setOccupeSauvegardeAuto(true);
    try {
      setSauvegardeAuto(await configurerDossierSauvegarde());
      notifier("Dossier de copie automatique enregistré sur ce poste.");
    } catch (erreur) {
      toast.erreur(String(erreur));
    } finally {
      setOccupeSauvegardeAuto(false);
    }
  }

  async function changerHeureSauvegarde(heure: string) {
    try {
      setSauvegardeAuto(await definirHeureSauvegarde(heure));
    } catch (erreur) {
      toast.erreur(String(erreur));
    }
  }

  async function basculerSauvegardeAuto() {
    if (!sauvegardeAuto) return;
    setOccupeSauvegardeAuto(true);
    try {
      const etat = await activerSauvegardeAuto(!sauvegardeAuto.actif);
      setSauvegardeAuto(etat);
      notifier(etat.actif ? "Copie automatique activée." : "Copie automatique désactivée.");
    } catch (erreur) {
      toast.erreur(String(erreur));
    } finally {
      setOccupeSauvegardeAuto(false);
    }
  }

  async function testerCopieAuto() {
    setOccupeSauvegardeAuto(true);
    try {
      const etat = await copierSauvegardeMaintenant();
      setSauvegardeAuto(etat);
      notifier(`Copie enregistrée : ${etat.dernierFichier ?? "dossier choisi"}.`);
    } catch (erreur) {
      toast.erreur(`Copie automatique impossible : ${String(erreur)}`);
    } finally {
      setOccupeSauvegardeAuto(false);
    }
  }

  async function restaurerBase() {
    const fichier = baseARestaurer;
    if (!fichier) return;
    try {
      await importerBase(new Uint8Array(await fichier.arrayBuffer()));
      reinitialiserJetonInstallation();
      notifier("Base restaurée. Rechargez la page pour repartir de la sauvegarde.");
      await actualiser();
    } catch (erreur) {
      toast.erreur(`Restauration impossible : ${String(erreur)}`);
    } finally {
      setBaseARestaurer(null);
      if (champBase.current) champBase.current.value = "";
    }
  }

  const annulerRestoration = () => {
    setBaseARestaurer(null);
    if (champBase.current) champBase.current.value = "";
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Paramètres du poste</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Configuration, synchronisation, agent d'empreinte et sauvegarde locale.
          </p>
        </div>
        {autorise && (
          <Link
            to="/pointage"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <ChevronLeftIcon className="size-4" aria-hidden="true" />
            Retour au pointage
          </Link>
        )}
      </header>

      {!autorise ? (
        <ParametresGate onValide={() => setAutorise(true)} />
      ) : (
        <div className="space-y-6">
          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Poste configuré</h2>
            {configuration ? (
              <dl className="mt-3 grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
                <div><dt className="font-medium">Google Sheet</dt><dd className="break-all">{configuration.spreadsheet_id}</dd></div>
                <div><dt className="font-medium">Onglet</dt><dd>{configuration.sheet_name}</dd></div>
                <div><dt className="font-medium">Type d'appareil</dt><dd>{configuration.type_appareil}</dd></div>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-gray-500">Configuration introuvable.</p>
            )}
            <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
              Le classeur cible est enregistré côté serveur : le poste ne peut pas choisir une autre destination.
              Chaque lot alimente aussi l’onglet « Synthèse » : une ligne par employé et par jour avec
              les heures d’arrivée, de pause et de départ, les retards détaillés, le total, les heures
              travaillées, le matricule et les méthodes. Les colonnes en retard sont en rouge.
            </p>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Synchronisation Google Sheets</h2>
            {etatSync ? (
              <dl className="mt-3 grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
                <div><dt className="font-medium">En attente</dt><dd>{etatSync.en_attente} pointage(s)</dd></div>
                <div><dt className="font-medium">En erreur</dt><dd>{etatSync.en_erreur} ligne(s)</dd></div>
                <div>
                  <dt className="font-medium">Dernière connexion</dt>
                  <dd>{etatSync.derniere_connexion ? new Date(etatSync.derniere_connexion).toLocaleString("fr-FR") : "jamais"}</dd>
                </div>
                <div><dt className="font-medium">Compteur anti-triche</dt><dd>{etatSync.compteur_non_sync} / 50</dd></div>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-gray-500">Chargement de l'état…</p>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={synchroniser}
                disabled={occupeSync}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {occupeSync ? "Synchronisation…" : "Synchroniser maintenant"}
              </button>
              <button
                type="button"
                onClick={exporterExcel}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200"
              >
                <DownloadIcon className="size-4" aria-hidden="true" />
                Exporter les pointages (.xlsx)
              </button>
            </div>
            <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
              Colonnes A:I : Matricule, Employé, Poste, Type, Méthode, Identité, Statut, ID, Synchronisé le.
              Seuls les pointages de la base locale sont exportés : aucun code client ni donnée de licence.
            </p>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Agent d'empreinte</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Adresse loopback et jeton affichés par l'agent au démarrage. Le SDK fabricant reste côté Windows.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="font-medium text-gray-700 dark:text-gray-200">URL de l'agent</span>
                <input
                  value={urlAgent}
                  onChange={evenement => setUrlAgent(evenement.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                />
              </label>
              <label className="text-sm">
                <span className="font-medium text-gray-700 dark:text-gray-200">Jeton</span>
                <input
                  type="password"
                  value={jetonAgent}
                  onChange={evenement => setJetonAgent(evenement.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={enregistrerAgent}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Enregistrer
              </button>
              <button
                type="button"
                onClick={tester}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200"
              >
                Tester l'agent
              </button>
            </div>
            {etatAgent && (
              <p className={`mt-3 text-sm ${etatAgent.ok ? "text-emerald-600" : "text-red-600"}`}>
                {etatAgent.message}
                {etatAgent.ok && ` · lecteur : ${etatAgent.lecteur_id}`}
              </p>
            )}
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Réinitialisation biométrique</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Supprime les modèles biométriques locaux de l'employé, y compris inactif. Le
              ré-enrôlement se fait ensuite depuis la liste des employés, avec le bouton
              « Enregistrer la biométrie ».
            </p>
            <p className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              La clé de chiffrement biométrique reste dans ce navigateur (IndexedDB) et n'est pas
              incluse dans <code>presence-local.db</code>. Après restauration sur un autre poste ou
              effacement des données du site, les modèles apparaissent « illisibles » : réinitialisez
              puis ré-enrôlez l'employé.
            </p>
            <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-700">
              {employes.map(employe => (
                <li key={employe.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">
                      {employe.prenom} {employe.nom}
                    </p>
                    <p className="text-gray-500 dark:text-gray-400">
                      {employe.matricule || "sans matricule"} · {employe.poste_libelle || "sans poste"} ·{" "}
                      <span
                        className={
                          employe.visage_enregistre && !employe.visage_lisible
                            ? "font-medium text-red-600 dark:text-red-400"
                            : undefined
                        }
                      >
                        visage{" "}
                        {employe.visage_enregistre
                          ? employe.visage_lisible
                            ? "enregistré"
                            : "illisible"
                          : "absent"}
                      </span>{" "}
                      ·{" "}
                      <span
                        className={
                          employe.empreinte_enregistre && !employe.empreinte_lisible
                            ? "font-medium text-red-600 dark:text-red-400"
                            : undefined
                        }
                      >
                        empreinte{" "}
                        {employe.empreinte_enregistre
                          ? employe.empreinte_lisible
                            ? "enregistrée"
                            : "illisible"
                          : "absente"}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEmployeAReinitialiser(employe)}
                    className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-600 hover:bg-red-50 dark:border-red-700 dark:hover:bg-red-950"
                  >
                    Réinitialiser
                  </button>
                </li>
              ))}
              {!employes.length && <li className="py-3 text-sm text-gray-500">Aucun employé créé.</li>}
            </ul>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Sauvegarde locale</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Le fichier `presence-local.db` contient la configuration du poste, les employés et les pointages.
              Conservez-le hors du poste : changer de domaine rend la base OPFS inaccessible sans restauration.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={sauvegarderBase}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200"
              >
                <DownloadIcon className="size-4" aria-hidden="true" />
                Télécharger la base
              </button>
              <input
                ref={champBase}
                type="file"
                accept=".db,application/x-sqlite3"
                onChange={evenement => setBaseARestaurer(evenement.target.files?.[0] ?? null)}
                className="max-w-xs text-xs text-gray-600 dark:text-gray-300"
              />
            </div>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">
              Copie automatique de la base
            </h2>
            {!sauvegardeAuto ? (
              <p className="mt-2 text-sm text-gray-500">Chargement de l'état…</p>
            ) : !sauvegardeAuto.disponible ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                Ce navigateur ne permet pas d'écrire automatiquement dans un dossier du poste. Le
                bouton « Télécharger la base » ci-dessus reste disponible.
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Chaque matin à {sauvegardeAuto.heure}, le poste copie{" "}
                  <code>presence-local.db</code> dans le dossier choisi, puis conserve{" "}
                  <code>presence-local-AAAA-MM-JJ.db</code> dans{" "}
                  <code>RHConnect-Lite-Sauvegardes</code>. Le poste doit être allumé et RHConnect
                  Lite ouvert ; une copie manquée est faite à la prochaine ouverture.
                </p>
                <dl className="mt-3 grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
                  <div>
                    <dt className="font-medium">Dossier sur ce poste</dt>
                    <dd className="break-all">{sauvegardeAuto.dossier ?? "Aucun dossier choisi"}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Emplacement affiché</dt>
                    <dd className="break-all">{sauvegardeAuto.destination ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Dernière copie</dt>
                    <dd>
                      {sauvegardeAuto.derniereCopie
                        ? new Date(sauvegardeAuto.derniereCopie).toLocaleString("fr-FR")
                        : "jamais"}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium">Prochaine copie</dt>
                    <dd>
                      {sauvegardeAuto.prochaineCopie
                        ? new Date(sauvegardeAuto.prochaineCopie).toLocaleString("fr-FR")
                        : "copie automatique inactive"}
                    </dd>
                  </div>
                </dl>
                {sauvegardeAuto.dernierFichier && (
                  <p className="mt-2 break-all text-xs text-gray-500 dark:text-gray-400">
                    Dernier fichier : {sauvegardeAuto.dernierFichier}
                  </p>
                )}
                {sauvegardeAuto.dernierEchec && (
                  <p className="mt-2 rounded-lg bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                    Dernier échec : {sauvegardeAuto.dernierEchec}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={choisirDossierSauvegarde}
                    disabled={occupeSauvegardeAuto}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {sauvegardeAuto.configure ? "Changer le dossier" : "Choisir le dossier"}
                  </button>
                  <label className="text-sm">
                    <span className="mr-2 font-medium text-gray-700 dark:text-gray-200">
                      Heure quotidienne
                    </span>
                    <input
                      type="time"
                      value={sauvegardeAuto.heure}
                      onChange={evenement => void changerHeureSauvegarde(evenement.target.value)}
                      className="rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={basculerSauvegardeAuto}
                    disabled={!sauvegardeAuto.configure || occupeSauvegardeAuto}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
                  >
                    {sauvegardeAuto.actif ? "Désactiver" : "Activer"}
                  </button>
                  <button
                    type="button"
                    onClick={testerCopieAuto}
                    disabled={!sauvegardeAuto.configure || occupeSauvegardeAuto}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
                  >
                    Tester la copie maintenant
                  </button>
                </div>
                <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                  Le navigateur ne communique pas le chemin absolu du dossier : il affiche seulement
                  son nom. Autorisez l'écriture lors du choix ; si l'autorisation est perdue,
                  choisissez à nouveau le dossier.
                </p>
              </>
            )}
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Journal d'audit (20 derniers événements)</h2>
            <ul className="mt-3 divide-y divide-gray-200 text-xs dark:divide-gray-700">
              {journal.map(ligne => (
                <li key={ligne.id} className="py-2 text-gray-600 dark:text-gray-300">
                  <span className="font-mono text-gray-400">{new Date(ligne.date).toLocaleString("fr-FR")}</span>{" "}
                  · <span className="font-medium">{ligne.action}</span>
                  {ligne.cible && ` · ${ligne.cible}`}
                  {ligne.detail && ` · ${ligne.detail}`}
                </li>
              ))}
              {!journal.length && <li className="py-3 text-gray-500">Aucun événement enregistré.</li>}
            </ul>
          </section>
        </div>
      )}

      <ConfirmDialog
        ouvert={employeAReinitialiser !== null}
        titre="Réinitialiser la biométrie"
        message={
          employeAReinitialiser
            ? `Réinitialiser la biométrie de ${employeAReinitialiser.prenom} ${employeAReinitialiser.nom} ? Les modèles visage et empreinte seront supprimés ; l'employé devra être ré-enrôlé depuis la liste des employés.`
            : ""
        }
        confirmation="Réinitialiser"
        onConfirmer={reinitialiser}
        onAnnuler={() => setEmployeAReinitialiser(null)}
      />

      <ConfirmDialog
        ouvert={baseARestaurer !== null}
        titre="Restaurer la sauvegarde"
        message="Remplacer toute la base locale par ce fichier ? Les données actuelles seront perdues."
        confirmation="Remplacer la base"
        onConfirmer={restaurerBase}
        onAnnuler={annulerRestoration}
      />
    </div>
  );
}
