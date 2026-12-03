import { useEffect, useState } from "react";
import { AlertIcon, CheckLineIcon, FolderIcon } from "../../icons";
import { useToast } from "../../context/toast";
import RestaurationConfiguration from "../../components/common/RestaurationConfiguration";
import { hacherMotDePasse, validerMotDePasse } from "../../lib/auth";
import {
  estInstalle,
  extraireSpreadsheetId,
  lireConfigPublique,
  testerClasseur,
  etapesInstallation,
  type CompteServicePublic,
  type InformationsClasseur,
  type TypeAppareil,
} from "../../lib/config";
import { lireMeta, query, transaction } from "../../lib/db";

const ETAPES = ["Google Sheet", "Compte Admin"];
const APPAREILS: { valeur: TypeAppareil; libelle: string }[] = [
  { valeur: "mobile", libelle: "Mobile (visage)" },
  { valeur: "pc", libelle: "PC (visage)" },
  { valeur: "pc-empreinte", libelle: "PC avec lecteur d'empreinte USB" },
];

function Champ({
  label,
  value,
  onChange,
  type = "text",
  placeholder = "",
  hint,
}: {
  label: string;
  value: string;
  onChange: (valeur: string) => void;
  type?: string;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={evenement => onChange(evenement.target.value)}
        className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
      />
      {hint && <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
    </label>
  );
}

function Stepper({ actuelle }: { actuelle: number }) {
  return (
    <ol className="mb-8 flex flex-wrap items-center gap-2">
      {ETAPES.map((libelle, index) => {
        const numero = index + 1;
        const active = numero === actuelle;
        const terminee = numero < actuelle;
        return (
          <li key={libelle} className="flex items-center gap-2">
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                active
                  ? "bg-brand-600 text-white"
                  : terminee
                    ? "bg-green-500 text-white"
                    : "bg-gray-200 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
              }`}
            >
              {terminee ? <CheckLineIcon className="size-4" aria-hidden="true" /> : numero}
            </span>
            <span className={`text-sm ${active ? "font-semibold" : "text-gray-500 dark:text-gray-400"}`}>
              {libelle}
            </span>
            {numero < ETAPES.length && <span className="mx-2 h-px w-8 bg-gray-300 dark:bg-gray-700" />}
          </li>
        );
      })}
    </ol>
  );
}

function BoutonAncienneConfiguration({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
    >
      <FolderIcon className="size-4" aria-hidden="true" />
      Partir d'une ancienne configuration ?
    </button>
  );
}

export default function Wizard() {
  const toast = useToast();
  const [etape, setEtape] = useState(1);
  const [dejaInstalle, setDejaInstalle] = useState<boolean | null>(null);
  const [restaurationAttente, setRestaurationAttente] = useState(false);
  const [restaurationOuverte, setRestaurationOuverte] = useState(false);
  const [lienSheet, setLienSheet] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [typeAppareil, setTypeAppareil] = useState<TypeAppareil>("pc");
  const [configPublic, setConfigPublic] = useState<CompteServicePublic | null>(null);
  const [classeur, setClasseur] = useState<InformationsClasseur | null>(null);
  const [admin, setAdmin] = useState({
    nom: "Administrateur",
    prenom: "Principal",
    email: "",
    password: "",
    confirmation: "",
  });
  const [occupe, setOccupe] = useState(false);

  const spreadsheetId = extraireSpreadsheetId(lienSheet);

  useEffect(() => {
    let actif = true;
    (async () => {
      try {
        const installe = await estInstalle();
        if (!actif) return;
        setDejaInstalle(installe);
        if (!installe) {
          const etat = await lireMeta("etat_installation");
          if (actif) setRestaurationAttente(etat === "restauration_en_attente");
        }
      } catch {
        if (actif) {
          setDejaInstalle(false);
          setRestaurationAttente(false);
        }
      }
    })();
    return () => {
      actif = false;
    };
  }, []);

  /* Le compte de service à partager dépend du classeur saisi : le serveur
     attribue le compte du client sans que l'utilisateur n'ait rien à choisir. */
  useEffect(() => {
    let actif = true;
    lireConfigPublique(spreadsheetId)
      .then(configuration => {
        if (actif) setConfigPublic(configuration);
      })
      .catch(() => {
        if (actif) toast.erreur("Serveur injoignable : configuration impossible.");
      });
    return () => {
      actif = false;
    };
  }, [spreadsheetId, toast]);

  const validerClasseur = async () => {
    setOccupe(true);
    try {
      if (!spreadsheetId) {
        toast.erreur("Lien ou identifiant du Google Sheet invalide.");
        return;
      }
      const donnees: InformationsClasseur = {
        spreadsheetId,
        sheetUrl: lienSheet.trim(),
        sheetName: sheetName.trim(),
        typeAppareil,
        compteService: configPublic?.compte_service || "non_configure",
      };
      const resultat = await testerClasseur(donnees);
      if (!resultat.ok) {
        toast.erreur(resultat.message);
        return;
      }
      setClasseur(donnees);
      toast.succes(resultat.message);
      setEtape(2);
    } finally {
      setOccupe(false);
    }
  };

  const terminer = async () => {
    if (!classeur) return;
    setOccupe(true);

    try {
      const erreurMotDePasse = validerMotDePasse(admin.password);
      if (erreurMotDePasse) {
        toast.erreur(erreurMotDePasse);
        return;
      }
      if (admin.password !== admin.confirmation) {
        toast.erreur("Les deux mots de passe ne correspondent pas.");
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email.trim())) {
        toast.erreur("Adresse e-mail invalide.");
        return;
      }
      if (!admin.nom.trim() || !admin.prenom.trim()) {
        toast.erreur("Le nom et le prénom de l'Admin sont obligatoires.");
        return;
      }

      const motsCles = await hacherMotDePasse(admin.password);
      const maintenant = new Date().toISOString();

      await transaction(
        etapesInstallation({
          classeur,
          admin: {
            id: globalThis.crypto.randomUUID(),
            nom: admin.nom.trim(),
            prenom: admin.prenom.trim(),
            email: admin.email.trim().toLowerCase(),
            sel: motsCles.sel,
            hash: motsCles.hash,
          },
          maintenant,
        }),
      );

      const admins = await query<{ n: number }>("SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'admin'");
      if (Number(admins[0]?.n) !== 1) {
        throw new Error("Le compte Admin n'a pas été créé correctement.");
      }

      setEtape(3);
      setDejaInstalle(true);
      toast.succes("Installation terminée : Google Sheet et compte Admin enregistrés.");
    } catch (erreur) {
      toast.erreur(
        `Installation annulée, rien n'a été enregistré. Détail : ${
          erreur instanceof Error ? erreur.message : String(erreur)
        }`,
      );
    } finally {
      setOccupe(false);
    }
  };

  if (dejaInstalle === null) {
    return <div className="p-10 text-center text-sm text-gray-500">Vérification du poste…</div>;
  }

  if (dejaInstalle && etape !== 3) {
    return (
      <div className="min-h-screen bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white md:p-8">
        <div className="mx-auto flex max-w-xl justify-end">
          <BoutonAncienneConfiguration onClick={() => setRestaurationOuverte(true)} />
        </div>
        <div className="mx-auto mt-4 max-w-xl rounded-xl bg-white p-8 text-center shadow dark:bg-gray-900">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Poste déjà configuré</h1>
          <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
            Ce poste possède déjà sa configuration Google Sheet et un compte Admin. Aucune nouvelle
            installation n'est possible sans effacement préalable des données locales.
          </p>
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Pour reprendre une sauvegarde exportée depuis Paramètres, utilisez le bouton
            « Partir d'une ancienne configuration ? » en haut à droite.
          </p>
        </div>
        <RestaurationConfiguration
          ouvert={restaurationOuverte}
          onFermer={() => setRestaurationOuverte(false)}
        />
      </div>
    );
  }

  if (restaurationAttente && etape !== 3) {
    return (
      <div className="min-h-screen bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white md:p-8">
        <div className="mx-auto flex max-w-xl justify-end">
          <BoutonAncienneConfiguration onClick={() => setRestaurationOuverte(true)} />
        </div>
        <div className="mx-auto mt-4 max-w-xl rounded-xl bg-white p-8 text-center shadow dark:bg-gray-900">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300">
            <FolderIcon className="size-7" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Restauration en attente</h1>
          <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
            Une sauvegarde a été importée, mais le test du Google Sheet et de la conformité de la
            base n'a pas encore été validé. Le poste reste inactif tant que ce test n'a pas réussi.
          </p>
          <button
            type="button"
            onClick={() => setRestaurationOuverte(true)}
            className="mt-5 rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700"
          >
            Reprendre la restauration
          </button>
        </div>
        <RestaurationConfiguration
          ouvert={restaurationOuverte}
          onFermer={() => setRestaurationOuverte(false)}
        />
      </div>
    );
  }

  if (etape === 3) {
    return (
      <div className="mx-auto max-w-xl rounded-xl bg-white p-8 text-center shadow dark:bg-gray-900">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300">
          <CheckLineIcon className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Installation terminée</h1>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
          Le Google Sheet et le compte Admin ont été enregistrés en une seule transaction.
        </p>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          L'écran d'accueil du service affiche immédiatement les quatre boutons de pointage.
          Le bouton « Paramètres / Administration » en haut à droite demande l'e-mail et le mot de
          passe de l'Admin pour créer les postes, les employés et consulter le tableau de bord.
        </p>
        <a
          href="/"
          className="mt-6 inline-block rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700"
        >
          Retour à l'accueil
        </a>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white md:p-8">
      <div className="mx-auto flex max-w-3xl justify-end">
        <BoutonAncienneConfiguration onClick={() => setRestaurationOuverte(true)} />
      </div>
      <div className="mx-auto mt-4 max-w-3xl rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900 md:p-8">
        <header className="mb-6">
          <h1 className="text-2xl font-bold">Configuration initiale</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Installation en deux étapes, sans code client : le Google Sheet puis le compte Admin.
            Aucune donnée n'est enregistrée avant la validation finale.
          </p>
        </header>

        <Stepper actuelle={etape} />

        {etape === 1 && (
          <section className="space-y-5">
            <h2 className="text-lg font-semibold">Étape 1 — Google Sheet</h2>
            <div className="rounded-lg bg-blue-50 p-4 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">
              Partagez ce classeur en <strong>Éditeur</strong> avec le compte de service qui lui est
              attribué :
              <code className="mt-1 block break-all font-mono">
                {spreadsheetId
                  ? configPublic?.compte_service || "lecture en cours…"
                  : "saisissez d'abord le lien du classeur ci-dessous"}
              </code>
              <span className="mt-1 block">
                Chaque classeur dispose de son propre compte : l'adresse ci-dessus est mise à jour
                automatiquement dès que le lien est saisi.
              </span>
              {configPublic?.compte_service === "non_configure" && (
                <span className="mt-2 block font-medium text-red-700 dark:text-red-300">
                  Aucun compte de service n'est installé sur le serveur.
                </span>
              )}
              {configPublic?.mode_test && (
                <span className="mt-2 block rounded-lg bg-red-100 p-2 font-medium text-red-800 dark:bg-red-950 dark:text-red-200">
                  <AlertIcon className="mr-1 inline size-4" aria-hidden="true" />
                  Mode test local actif : aucune ligne ne sera écrite dans votre classeur et aucun
                  pointage ne sera marqué « synchronisé ». Installez la clé du compte de service et
                  désactivez RHCL_SHEETS_TEST avant de pointer.
                </span>
              )}
            </div>
            <Champ
              label="Lien ou identifiant du Google Sheet"
              value={lienSheet}
              onChange={setLienSheet}
              placeholder="https://docs.google.com/spreadsheets/d/1AbC…/edit"
            />
            <Champ
              label="Nom de l'onglet (feuille)"
              value={sheetName}
              onChange={setSheetName}
              placeholder="Sheet1"
            />
            <p className="-mt-3 text-xs text-gray-500 dark:text-gray-400">
              Saisissez le nom de l’onglet en bas du classeur (par exemple <code>Sheet1</code>), pas
              le nom du fichier. Le fichier est déjà identifié par le lien ou l’identifiant ci-dessus.
            </p>
            <label className="block">
              <span className="text-sm font-medium text-gray-700 dark:text-gray-200">Type d'appareil</span>
              <select
                value={typeAppareil}
                onChange={evenement => setTypeAppareil(evenement.target.value as TypeAppareil)}
                className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800"
              >
                {APPAREILS.map(appareil => (
                  <option key={appareil.valeur} value={appareil.valeur}>
                    {appareil.libelle}
                  </option>
                ))}
              </select>
            </label>
            {configPublic && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Colonnes attendues (A:H) : {configPublic.colonnes.join(" | ")}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={validerClasseur}
                disabled={occupe || !lienSheet.trim() || !sheetName.trim()}
                className="rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {occupe ? "Test en cours…" : "Tester et continuer"}
              </button>
            </div>
          </section>
        )}

        {etape === 2 && (
          <section className="space-y-5">
            <h2 className="text-lg font-semibold">Étape 2 — Compte Admin</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              L'Admin est la seule personne qui administrera ce poste. Il créera ensuite les
              employés avec leur nom, leur e-mail et leur poste : aucun mot de passe employé.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Champ label="Nom" value={admin.nom} onChange={valeur => setAdmin({ ...admin, nom: valeur })} />
              <Champ
                label="Prénom"
                value={admin.prenom}
                onChange={valeur => setAdmin({ ...admin, prenom: valeur })}
              />
            </div>
            <Champ
              label="E-mail"
              type="email"
              value={admin.email}
              onChange={valeur => setAdmin({ ...admin, email: valeur })}
              placeholder="admin@entreprise.fr"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Champ
                label="Mot de passe"
                type="password"
                value={admin.password}
                onChange={valeur => setAdmin({ ...admin, password: valeur })}
                hint="12 caractères minimum, majuscule, minuscule et chiffre."
              />
              <Champ
                label="Confirmer le mot de passe"
                type="password"
                value={admin.confirmation}
                onChange={valeur => setAdmin({ ...admin, confirmation: valeur })}
              />
            </div>
            <div className="rounded-lg bg-gray-50 p-4 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
              Récapitulatif : classeur <strong>{classeur?.spreadsheetId}</strong> · onglet{" "}
              <strong>{classeur?.sheetName}</strong> · appareil <strong>{classeur?.typeAppareil}</strong>.
            </div>
            <div className="flex justify-between">
              <button
                type="button"
                onClick={() => setEtape(1)}
                className="rounded-lg border border-gray-300 px-5 py-3 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={terminer}
                disabled={occupe}
                className="rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {occupe ? "Enregistrement…" : "Terminer l'installation"}
              </button>
            </div>
          </section>
        )}
      </div>

      <RestaurationConfiguration
        ouvert={restaurationOuverte}
        onFermer={() => setRestaurationOuverte(false)}
      />
    </div>
  );
}
