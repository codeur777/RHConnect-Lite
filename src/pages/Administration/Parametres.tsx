import { useEffect, useState } from "react";
import { Link } from "react-router";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import ParametresGate from "../../components/pointage/ParametresGate";
import { useToast } from "../../context/toast";
import { ChevronLeftIcon, DownloadIcon } from "../../icons";
import {
  activerNouveauCode,
  consommerActivationInstallee,
  lireActivationLocale,
  masquerCodeActivation,
  miseAJourAutorisee,
  quotaEmployes,
  rafraichirActivation,
  type Activation,
  type QuotaEmployes,
} from "../../lib/activation";
import { reinitialiserBiometrie, listerEtatsBiometries } from "../../lib/biometrie";
import { mettreAJourSite } from "../../lib/config";
import { query } from "../../lib/db";
import {
  enregistrerConfigurationAgent,
  lireConfigurationAgent,
  testerAgent,
  type EtatAgent,
} from "../../lib/empreinte";
import { exporterPointagesXlsx } from "../../lib/export";
import { etatSynchronisation, synchroniserMaintenant } from "../../lib/sync";
import { appliquerMiseAJour, VERSION_AFFICHEE } from "../../lib/version";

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
  site: string;
  type_societe: string;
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
  const [site, setSite] = useState("");
  const [occupeSite, setOccupeSite] = useState(false);
  const [employes, setEmployes] = useState<EmployeLigne[]>([]);
  const [urlAgent, setUrlAgent] = useState(() => lireConfigurationAgent().url);
  const [jetonAgent, setJetonAgent] = useState(() => lireConfigurationAgent().token);
  const [etatAgent, setEtatAgent] = useState<EtatAgent | null>(null);
  const [etatSync, setEtatSync] = useState<EtatSync | null>(null);
  const [journal, setJournal] = useState<JournalLigne[]>([]);
  const [occupeSync, setOccupeSync] = useState(false);
  const [employeAReinitialiser, setEmployeAReinitialiser] = useState<EmployeLigne | null>(null);
  const [activation, setActivation] = useState<Activation | null>(null);
  const [quota, setQuota] = useState<QuotaEmployes | null>(null);
  const [codeRenouvellement, setCodeRenouvellement] = useState("");
  const [occupeActivation, setOccupeActivation] = useState(false);
  const [occupeMaj, setOccupeMaj] = useState(false);

  function notifier(texte: string) {
    if (/impossible|erreur|refus|échec|invalide/i.test(texte)) toast.erreur(texte);
    else if (/attention|ancien|invalider|remettez/i.test(texte)) toast.attention(texte);
    else toast.succes(texte);
  }

  async function actualiser() {
    const [configs, lignes, etatsBiometrie, synchronisation, journalLocal, activationLocale, quotaActuel] =
      await Promise.all([
        query<ConfigurationLigne>(
          "SELECT spreadsheet_id, sheet_name, site, type_societe FROM configuration LIMIT 1",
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
        lireActivationLocale(),
        quotaEmployes(),
      ]);
    const conf = configs[0] ?? null;
    setConfiguration(conf);
    setSite(conf?.site ?? "");
    setActivation(activationLocale);
    setQuota(quotaActuel);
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

  async function enregistrerSite() {
    if (!configuration) return;
    setOccupeSite(true);
    try {
      const valeur = await mettreAJourSite(site);
      setSite(valeur);
      setConfiguration(etat => (etat ? { ...etat, site: valeur } : etat));
      notifier(valeur ? `Site enregistré : ${valeur}.` : "Nom du site effacé.");
    } catch (erreur) {
      toast.erreur(String(erreur));
    } finally {
      setOccupeSite(false);
    }
  }

  async function verifierActivation() {
    setOccupeActivation(true);
    try {
      const resultat = await rafraichirActivation();
      if (!resultat) {
        setActivation(null);
        toast.attention("Ce poste n'est pas encore activé : saisissez le code fourni avec la licence.");
      } else {
        setActivation(resultat);
        notifier("Activation vérifiée et cache local mis à jour.");
      }
      setQuota(await quotaEmployes());
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupeActivation(false);
    }
  }

  async function enregistrerCodeActivation() {
    const code = codeRenouvellement.trim();
    if (!code) {
      toast.erreur("Saisissez un code d'activation.");
      return;
    }
    setOccupeActivation(true);
    try {
      const nouvelle = await activerNouveauCode(code);
      setActivation(nouvelle);
      setCodeRenouvellement("");
      let avertissement = "";
      try {
        await consommerActivationInstallee(nouvelle.code);
      } catch {
        avertissement = " Le marquage dans le classeur sera réessayé automatiquement.";
      }
      setQuota(await quotaEmployes());
      const limite = nouvelle.utilisateurs_max ?? "illimité";
      toast.succes(
        `Activation enregistrée : ${limite} employé(s) maximum.${avertissement}`,
      );
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupeActivation(false);
    }
  }

  async function mettreAJourApplication() {
    setOccupeMaj(true);
    try {
      const resultat = await appliquerMiseAJour();
      if (resultat === "a_jour") toast.succes("L'application est déjà à jour.");
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupeMaj(false);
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

  const majPossible = miseAJourAutorisee(activation);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Paramètres du poste</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Configuration, synchronisation, agent d'empreinte et biométrie.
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
              <>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <label className="text-sm sm:col-span-2">
                    <span className="font-medium text-gray-700 dark:text-gray-200">Nom du site</span>
                    <div className="mt-1 flex flex-wrap gap-3">
                      <input
                        value={site}
                        onChange={evenement => setSite(evenement.target.value)}
                        maxLength={120}
                        placeholder="Ex. : Siège Lomé, Agbalépédo"
                        className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={enregistrerSite}
                        disabled={occupeSite}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {occupeSite ? "Enregistrement…" : "Enregistrer le site"}
                      </button>
                    </div>
                    <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                      Ce nom est local à ce poste et sera envoyé dans la colonne « Site » du Google Sheet.
                    </span>
                  </label>
                  <div className="text-sm text-gray-600 dark:text-gray-300">
                    <dt className="font-medium">Type de société</dt>
                    <dd>{configuration.type_societe === "universite" ? "Université" : "Entreprise"}</dd>
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-300">
                    <dt className="font-medium">Onglet</dt>
                    <dd>{configuration.sheet_name}</dd>
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-300 sm:col-span-2">
                    <dt className="font-medium">Google Sheet</dt>
                    <dd className="break-all">{configuration.spreadsheet_id}</dd>
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-gray-500">Configuration introuvable.</p>
            )}
            <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
              Le classeur cible est enregistré côté serveur : le poste ne peut pas choisir une autre destination.
              Chaque lot alimente aussi l’onglet « Synthèse » : une ligne par employé et par jour avec
              les heures d’arrivée, de pause et de départ, les retards détaillés, le total, les heures
              travaillées, le matricule, les méthodes et le site. Les colonnes en retard sont en rouge. Pour un
              poste flexible, une ligne est écrite par arrivée et son départ, avec « Non-marqué » en
              rouge tant que le départ n’a pas été enregistré.
            </p>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-gray-900 dark:text-white">
                  Activation et mises à jour
                </h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Code d'activation, quota d'employés et version installée de ce poste.
                </p>
              </div>
              <span className="rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-gray-600 dark:border-gray-700 dark:text-gray-300">
                {VERSION_AFFICHEE}
              </span>
            </div>

            {!activation ? (
              <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                <strong>Non activé.</strong> Ce poste continue de fonctionner sans limite tant
                qu'aucun code n'est saisi. Saisissez le code fourni avec la licence pour activer le
                quota et les mises à jour.
              </div>
            ) : (
              <dl className="mt-3 grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
                <div>
                  <dt className="font-medium">Code d'activation</dt>
                  <dd className="font-mono">{masquerCodeActivation(activation.code)}</dd>
                </div>
                <div>
                  <dt className="font-medium">Quota employés</dt>
                  <dd>
                    {quota?.utilises ?? 0} / {activation.utilisateurs_max ?? "illimité"}
                    {quota?.atteint ? " · quota atteint" : ""}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium">Mises à jour</dt>
                  <dd className={majPossible ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}>
                    {majPossible ? "Autorisées" : "Non autorisées"}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium">Date limite de mise à jour</dt>
                  <dd>{activation.date_limite ?? "non définie"}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="font-medium">Dernière vérification</dt>
                  <dd>{new Date(activation.verifie_le).toLocaleString("fr-FR")}</dd>
                </div>
              </dl>
            )}

            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={verifierActivation}
                disabled={occupeActivation}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200 disabled:opacity-50"
              >
                {occupeActivation ? "Vérification…" : "Vérifier l'activation"}
              </button>
              <button
                type="button"
                onClick={mettreAJourApplication}
                disabled={!majPossible || occupeMaj}
                title={
                  majPossible
                    ? "Installer la version disponible"
                    : "Les mises à jour ne sont pas autorisées pour ce code ou la date limite est dépassée."
                }
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {occupeMaj ? "Mise à jour…" : "Mettre à jour"}
              </button>
            </div>
            {activation && !majPossible && (
              <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                Les mises à jour restent bloquées : elles doivent être autorisées dans le classeur
                d'activation et la date limite ne doit pas être dépassée. L'application continue de
                fonctionner sur la version installée.
              </p>
            )}

            <div className="mt-5 border-t border-gray-200 pt-4 dark:border-gray-700">
              <label className="block text-sm">
                <span className="font-medium text-gray-700 dark:text-gray-200">
                  {activation ? "Remplacer le code d'activation" : "Saisir un code d'activation"}
                </span>
                <div className="mt-1 flex flex-wrap gap-3">
                  <input
                    value={codeRenouvellement}
                    onChange={evenement => setCodeRenouvellement(evenement.target.value)}
                    placeholder="XXXX-XXXX-XXXX"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 font-mono uppercase dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={enregistrerCodeActivation}
                    disabled={occupeActivation || !codeRenouvellement.trim()}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Enregistrer le code
                  </button>
                </div>
                <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                  Un code n'est utilisable qu'une seule fois. Le renouvellement remplace le quota et
                  l'autorisation de mise à jour sans effacer les données du poste.
                </span>
              </label>
            </div>
          </section>

          <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
            <h2 className="font-semibold text-gray-900 dark:text-white">Synchronisation Google Sheets</h2>
            {etatSync ? (
              <dl className="mt-3 grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
                <div><dt className="font-medium">En attente</dt><dd>{etatSync.en_attente} pointage(s)</dd></div>
                <div><dt className="font-medium">En erreur</dt><dd>{etatSync.en_erreur} ligne(s)</dd></div>
                <div>
                  <dt className="font-medium">Décisions Admin en attente</dt>
                  <dd>
                    {etatSync.decisions_en_attente} décision(s)
                    {etatSync.decisions_en_erreur > 0
                      ? ` · ${etatSync.decisions_en_erreur} en erreur`
                      : ""}
                  </dd>
                </div>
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
              Colonnes A:J : Matricule, Employé, Poste, Type, Méthode, Identité, Statut, ID, Synchronisé le, Site.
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
              La clé de chiffrement biométrique reste dans ce navigateur (IndexedDB). Après
              effacement des données du site ou changement de navigateur, les modèles apparaissent
              « illisibles » : réinitialisez puis ré-enrôlez l'employé.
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
    </div>
  );
}
