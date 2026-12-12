import { useEffect, useState } from "react";
import { AlertIcon, CheckLineIcon } from "../../icons";
import { useToast } from "../../context/toast";
import {
  chiffrerActivation,
  consommerActivationInstallee,
  miseAJourAutorisee,
  verifierCodeActivation,
  type Activation,
} from "../../lib/activation";
import { hacherMotDePasse, validerMotDePasse } from "../../lib/auth";
import {
  estInstalle,
  extraireSpreadsheetId,
  lireConfigPublique,
  testerClasseur,
  etapesInstallation,
  type CompteServicePublic,
  type InformationsClasseur,
  type TypeSociete,
} from "../../lib/config";
import { query, transaction } from "../../lib/db";

const ETAPES = ["Google Sheet", "Compte Admin"];
const TYPES_SOCIETE: { valeur: TypeSociete; libelle: string; aide: string }[] = [
  { valeur: "entreprise", libelle: "Entreprise", aide: "Postes créés manuellement." },
  {
    valeur: "universite",
    libelle: "Université",
    aide: "Crée automatiquement le poste « Enseignant » (arrivée/départ, sans horaire fixe).",
  },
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

export default function Wizard() {
  const toast = useToast();
  const [etape, setEtape] = useState(1);
  const [dejaInstalle, setDejaInstalle] = useState<boolean | null>(null);
  const [lienSheet, setLienSheet] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [site, setSite] = useState("");
  const [typeSociete, setTypeSociete] = useState<TypeSociete>("entreprise");
  const [configPublic, setConfigPublic] = useState<CompteServicePublic | null>(null);
  const [classeur, setClasseur] = useState<InformationsClasseur | null>(null);
  const [codeActivation, setCodeActivation] = useState("");
  const [activation, setActivation] = useState<Activation | null>(null);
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
    estInstalle()
      .then(installe => {
        if (actif) setDejaInstalle(installe);
      })
      .catch(() => {
        if (actif) setDejaInstalle(false);
      });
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
      if (site.trim().length < 2) {
        toast.erreur("Indiquez le nom du site (au moins 2 caractères).");
        return;
      }
      if (!codeActivation.trim()) {
        toast.erreur("Saisissez le code d'activation fourni avec RHConnect Lite.");
        return;
      }
      const donnees: InformationsClasseur = {
        spreadsheetId,
        sheetUrl: lienSheet.trim(),
        sheetName: sheetName.trim(),
        /* Conservé pour le contrat API ; la configuration ne demande plus ce choix. */
        typeAppareil: "pc",
        site: site.trim(),
        typeSociete,
        compteService: configPublic?.compte_service || "non_configure",
      };
      const resultat = await testerClasseur(donnees);
      if (!resultat.ok) {
        toast.erreur(resultat.message);
        return;
      }

      /* Le classeur client est accessible : on valide ensuite le code, sans
         le consommer. Un code invalide bloque l'installation. */
      let verifiee: Activation;
      try {
        verifiee = await verifierCodeActivation(codeActivation);
      } catch (erreur) {
        toast.erreur(erreur instanceof Error ? erreur.message : "Code d'activation invalide.");
        return;
      }

      setClasseur(donnees);
      setActivation(verifiee);
      toast.succes(`${resultat.message} Code d'activation validé.`);
      setEtape(2);
    } finally {
      setOccupe(false);
    }
  };

  const terminer = async () => {
    if (!classeur) return;
    if (!activation) {
      toast.erreur("Code d'activation manquant : revenez à l'étape 1 pour le valider.");
      setEtape(1);
      return;
    }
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
      const chiffree = await chiffrerActivation(activation);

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
          activation: { payloadChiffre: chiffree.payloadChiffre, iv: chiffree.iv },
        }),
      );

      const admins = await query<{ n: number }>("SELECT COUNT(*) AS n FROM utilisateurs WHERE role = 'admin'");
      if (Number(admins[0]?.n) !== 1) {
        throw new Error("Le compte Admin n'a pas été créé correctement.");
      }

      /* Le code n'est consommé qu'après une installation locale réussie. Si le
         réseau échoue, un drapeau permet de réessayer plus tard sans bloquer. */
      let avertissement = "";
      try {
        await consommerActivationInstallee(activation.code);
      } catch {
        avertissement =
          " Le code n'a pas encore pu être marqué comme utilisé : il sera réessayé automatiquement.";
      }

      setEtape(3);
      setDejaInstalle(true);
      toast.succes(
        `Installation terminée : Google Sheet, activation et compte Admin enregistrés.${avertissement}`,
      );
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
      <div className="flex min-h-screen items-center justify-center bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white">
        <div className="w-full max-w-xl rounded-xl bg-white p-8 text-center shadow dark:bg-gray-900">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Poste déjà configuré</h1>
          <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
            Ce poste possède déjà sa configuration Google Sheet et un compte Admin. Aucune nouvelle
            installation n'est possible sans effacement préalable des données locales.
          </p>
        </div>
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
      <div className="mx-auto max-w-3xl rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900 md:p-8">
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
              label="Nom du site"
              value={site}
              onChange={setSite}
              placeholder="Ex. : Siège Lomé, Agbalépédo"
              hint="Une entreprise peut avoir plusieurs sites : indiquez le site de ce poste."
            />
            <label className="block">
              <span className="text-sm font-medium text-gray-700 dark:text-gray-200">Type de société</span>
              <select
                value={typeSociete}
                onChange={evenement => setTypeSociete(evenement.target.value as TypeSociete)}
                className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800"
              >
                {TYPES_SOCIETE.map(type => (
                  <option key={type.valeur} value={type.valeur}>
                    {type.libelle}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                {TYPES_SOCIETE.find(type => type.valeur === typeSociete)?.aide}
              </span>
            </label>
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
            <Champ
              label="Code d'activation"
              value={codeActivation}
              onChange={setCodeActivation}
              placeholder="XXXX-XXXX-XXXX"
              hint="Code à 12 caractères fourni avec votre licence. Il est vérifié avec le classeur, dans un seul clic."
            />
            {configPublic && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Colonnes attendues (A:I) : {configPublic.colonnes.join(" | ")}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={validerClasseur}
                disabled={
                  occupe ||
                  !site.trim() ||
                  !lienSheet.trim() ||
                  !sheetName.trim() ||
                  !codeActivation.trim()
                }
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
              Récapitulatif : site <strong>{classeur?.site}</strong> · société{" "}
              <strong>{classeur?.typeSociete === "universite" ? "Université" : "Entreprise"}</strong> ·
              classeur <strong>{classeur?.spreadsheetId}</strong> · onglet{" "}
              <strong>{classeur?.sheetName}</strong>.
              {activation && (
                <span className="mt-1 block">
                  Activation : jusqu'à <strong>{activation.utilisateurs_max ?? "illimité"}</strong>{" "}
                  employé(s) · mises à jour{" "}
                  <strong>{miseAJourAutorisee(activation) ? "autorisées" : "non autorisées"}</strong>
                  {activation.date_limite ? ` · date limite ${activation.date_limite}` : ""}.
                </span>
              )}
              {classeur?.typeSociete === "universite" && (
                <span className="mt-1 block">
                  Le poste « Enseignant » (arrivée/départ, sans horaire fixe) sera créé automatiquement.
                </span>
              )}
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
    </div>
  );
}
