import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../../context/toast";
import { AlertIcon, CheckLineIcon, CloseIcon, FolderIcon } from "../../icons";
import {
  extraireSpreadsheetId,
  lireConfigPublique,
  testerClasseur,
  type CompteServicePublic,
  type InformationsClasseur,
  type TypeAppareil,
} from "../../lib/config";
import {
  annulerImport,
  confirmerImport,
  importerBase,
  lireMeta,
} from "../../lib/db";
import { reinitialiserJetonInstallation } from "../../lib/installation";
import {
  finaliserRestauration,
  inspecterBaseRestauree,
  type ApercuRestauration,
} from "../../lib/restauration";
import ConfirmDialog from "./ConfirmDialog";

const APPAREILS: { valeur: TypeAppareil; libelle: string }[] = [
  { valeur: "mobile", libelle: "Mobile (visage)" },
  { valeur: "pc", libelle: "PC (visage)" },
  { valeur: "pc-empreinte", libelle: "PC avec lecteur d'empreinte USB" },
];

function messageErreur(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

function Ligne({ libelle, valeur }: { libelle: string; valeur: string }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800">
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {libelle}
      </dt>
      <dd className="mt-0.5 text-sm font-semibold text-gray-900 dark:text-white">{valeur}</dd>
    </div>
  );
}

interface Props {
  ouvert: boolean;
  onFermer: () => void;
}

/**
 * Import d'une sauvegarde `presence-local.db` depuis l'écran de configuration.
 *
 * L'import remplace la base locale puis place le poste en attente. Le bouton
 * final teste réellement le Google Sheet et contrôle la conformité de la base
 * avant de repasser le poste à « installé » et de recharger l'application.
 */
export default function RestaurationConfiguration({ ouvert, onFermer }: Props) {
  const toast = useToast();
  const champFichier = useRef<HTMLInputElement>(null);
  const boutonFermer = useRef<HTMLButtonElement>(null);
  const fermerRef = useRef<() => void>(() => undefined);

  const [fichier, setFichier] = useState<File | null>(null);
  const [apercu, setApercu] = useState<ApercuRestauration | null>(null);
  const [lien, setLien] = useState("");
  const [onglet, setOnglet] = useState("");
  const [typeAppareil, setTypeAppareil] = useState<TypeAppareil>("pc");
  const [configPublic, setConfigPublic] = useState<CompteServicePublic | null>(null);
  const [occupe, setOccupe] = useState<"import" | "test" | null>(null);
  const [erreur, setErreur] = useState("");
  const [importEffectue, setImportEffectue] = useState(false);
  const [snapshotDisponible, setSnapshotDisponible] = useState(false);
  const [confirmerAbandon, setConfirmerAbandon] = useState(false);
  const [reussi, setReussi] = useState(false);

  const spreadsheetId = extraireSpreadsheetId(lien);

  /* À chaque ouverture : remise à zéro, puis reprise automatique si un import
     a été interrompu par un rechargement du navigateur. */
  useEffect(() => {
    if (!ouvert) return;

    setFichier(null);
    setApercu(null);
    setLien("");
    setOnglet("");
    setTypeAppareil("pc");
    setConfigPublic(null);
    setErreur("");
    setImportEffectue(false);
    setSnapshotDisponible(false);
    setConfirmerAbandon(false);
    setReussi(false);
    setOccupe(null);
    if (champFichier.current) champFichier.current.value = "";

    let actif = true;
    (async () => {
      try {
        const enAttente = (await lireMeta("etat_installation")) === "restauration_en_attente";
        if (!actif || !enAttente) return;

        setOccupe("import");
        const resultat = await inspecterBaseRestauree();
        if (!actif) return;
        setApercu(resultat);
        setImportEffectue(true);
        setSnapshotDisponible(false);
        if (resultat.configuration) {
          setLien(resultat.configuration.sheetUrl || resultat.configuration.spreadsheetId);
          setOnglet(resultat.configuration.sheetName);
          setTypeAppareil(resultat.configuration.typeAppareil);
        }
      } catch (cause) {
        if (actif) setErreur(`Reprise impossible : ${messageErreur(cause)}`);
      } finally {
        if (actif) setOccupe(null);
      }
    })();

    return () => {
      actif = false;
    };
  }, [ouvert]);

  /* Le compte de service à partager est propre au classeur saisi. */
  useEffect(() => {
    if (!ouvert || !spreadsheetId) {
      setConfigPublic(null);
      return;
    }
    let actif = true;
    lireConfigPublique(spreadsheetId)
      .then(configuration => {
        if (actif) setConfigPublic(configuration);
      })
      .catch(() => {
        if (actif) setConfigPublic(null);
      });
    return () => {
      actif = false;
    };
  }, [ouvert, spreadsheetId]);

  const demanderFermeture = () => {
    if (occupe) return;
    if (importEffectue && !reussi) {
      setConfirmerAbandon(true);
      return;
    }
    onFermer();
  };
  fermerRef.current = demanderFermeture;

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) fermerRef.current();
    };
    document.addEventListener("keydown", gererTouche);
    boutonFermer.current?.focus();
    return () => document.removeEventListener("keydown", gererTouche);
  }, [ouvert, occupe]);

  function remplirChamps(resultat: ApercuRestauration) {
    if (!resultat.configuration) return;
    setLien(resultat.configuration.sheetUrl || resultat.configuration.spreadsheetId);
    setOnglet(resultat.configuration.sheetName);
    setTypeAppareil(resultat.configuration.typeAppareil);
  }

  async function importer() {
    if (!fichier) return;
    setOccupe("import");
    setErreur("");

    try {
      const octets = new Uint8Array(await fichier.arrayBuffer());
      await importerBase(octets, { marquerRestauration: true });
      reinitialiserJetonInstallation();

      /* Le snapshot existe dès que l'import a réussi : une fermeture pourra
         remettre la base d'avant la restauration. */
      setImportEffectue(true);
      setSnapshotDisponible(true);

      const resultat = await inspecterBaseRestauree();
      setApercu(resultat);
      remplirChamps(resultat);

      if (!resultat.conforme) {
        setErreur(
          "La sauvegarde a été importée mais elle n'est pas conforme. Consultez les anomalies ci-dessous ou choisissez un autre fichier.",
        );
      } else {
        toast.succes("Sauvegarde importée. Vérifiez les informations puis lancez le test final.");
      }
    } catch (cause) {
      setErreur(`Import impossible : ${messageErreur(cause)}`);
    } finally {
      setOccupe(null);
    }
  }

  async function testerEtRestaurer() {
    if (!apercu?.conforme) return;

    const identifiant = extraireSpreadsheetId(lien);
    if (!identifiant) {
      setErreur("Lien ou identifiant du Google Sheet invalide.");
      return;
    }
    if (!onglet.trim()) {
      setErreur("Le nom de l'onglet Google Sheet est obligatoire.");
      return;
    }

    setOccupe("test");
    setErreur("");

    try {
      const classeur: InformationsClasseur = {
        spreadsheetId: identifiant,
        sheetUrl:
          lien.trim() || `https://docs.google.com/spreadsheets/d/${identifiant}/edit`,
        sheetName: onglet.trim(),
        typeAppareil,
        compteService: configPublic?.compte_service || "non_configure",
      };

      /* Second contrôle juste avant le test réseau : la base n'a pas pu changer
         entre-temps sans une nouvelle action de l'utilisateur. */
      const controle = await inspecterBaseRestauree();
      if (!controle.conforme) {
        setApercu(controle);
        setErreur(
          "La base n'est plus conforme. Corrigez les anomalies ou importez une autre sauvegarde.",
        );
        return;
      }

      const test = await testerClasseur(classeur);
      if (!test.ok) {
        setErreur(test.message);
        toast.erreur(test.message);
        return;
      }

      await finaliserRestauration({
        classeur,
        nomFichier: fichier?.name || "presence-local.db",
        compteurs: controle.compteurs,
      });
      await confirmerImport().catch(() => undefined);

      setReussi(true);
      toast.succes("Google Sheet et base validés. Rechargement du poste…");
      window.setTimeout(() => window.location.replace("/"), 900);
    } catch (cause) {
      setErreur(`Restauration impossible : ${messageErreur(cause)}`);
    } finally {
      setOccupe(null);
    }
  }

  function choisirAutreFichier() {
    setApercu(null);
    setFichier(null);
    setErreur("");
    if (champFichier.current) champFichier.current.value = "";
  }

  async function abandonner() {
    try {
      if (snapshotDisponible) {
        await annulerImport();
        reinitialiserJetonInstallation();
        toast.succes("Base précédente restaurée : aucun changement n'a été appliqué.");
      } else {
        toast.attention(
          "La sauvegarde importée reste en attente : le poste ne sera utilisable qu'après un test réussi.",
        );
      }
    } catch (cause) {
      toast.erreur(`Retour à la base précédente impossible : ${messageErreur(cause)}`);
      return;
    } finally {
      setConfirmerAbandon(false);
    }
    onFermer();
  }

  if (!ouvert) return null;

  const enCours = occupe !== null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/60 p-4"
        onMouseDown={evenement => {
          if (evenement.target === evenement.currentTarget && !enCours) demanderFermeture();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="restauration-titre"
          className="my-6 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
        >
          <header className="flex items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
            <div>
              <h2 id="restauration-titre" className="text-lg font-semibold text-gray-900 dark:text-white">
                Partir d'une ancienne configuration
              </h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                Importez le fichier <code>presence-local.db</code> exporté depuis
                Paramètres → Sauvegarde locale, puis validez le Google Sheet et la base.
              </p>
            </div>
            <button
              ref={boutonFermer}
              type="button"
              onClick={demanderFermeture}
              disabled={enCours}
              aria-label="Fermer la restauration"
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
            >
              <CloseIcon className="size-5" aria-hidden="true" />
            </button>
          </header>

          {erreur && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
            >
              <AlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <span>{erreur}</span>
            </div>
          )}

          {reussi ? (
            <div className="py-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300">
                <CheckLineIcon className="size-7" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-xl font-bold text-gray-900 dark:text-white">
                Configuration restaurée
              </h3>
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                Le Google Sheet et la base ont été validés. Le poste redémarre avec toutes ses
                fonctionnalités.
              </p>
            </div>
          ) : !apercu ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-lg bg-blue-50 p-4 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">
                <p>
                  La sauvegarde contient la configuration du poste, les employés, les badges, les
                  pointages et le jeton d'installation. <strong>La base locale actuelle sera
                  remplacée</strong> ; elle ne sera validée qu'après le test final.
                </p>
                <p className="mt-2">
                  La clé biométrique AES n'est pas incluse dans le fichier. Sur un autre navigateur,
                  les modèles visage et empreinte seront illisibles et devront être ré-enrôlés.
                </p>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-gray-300 px-6 py-10 text-center transition hover:border-brand-500 hover:bg-brand-50/40 dark:border-gray-700 dark:hover:border-brand-500 dark:hover:bg-brand-950/20">
                <FolderIcon className="size-9 text-gray-400" aria-hidden="true" />
                <span className="mt-3 text-sm font-semibold text-gray-800 dark:text-gray-100">
                  {fichier ? fichier.name : "Choisir une sauvegarde .db"}
                </span>
                <span className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {fichier
                    ? `${Math.max(1, Math.round(fichier.size / 1024))} Ko · cliquez pour changer de fichier`
                    : "Fichier exporté depuis Paramètres → Sauvegarde locale"}
                </span>
                <input
                  ref={champFichier}
                  type="file"
                  accept=".db,application/x-sqlite3"
                  onChange={evenement => {
                    setFichier(evenement.target.files?.[0] ?? null);
                    setErreur("");
                  }}
                  disabled={enCours}
                  className="sr-only"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={demanderFermeture}
                  disabled={enCours}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={importer}
                  disabled={enCours || !fichier}
                  className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {occupe === "import" ? "Import et vérification…" : "Importer et vérifier"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              {importEffectue && !snapshotDisponible && (
                <div className="rounded-lg bg-orange-50 p-3 text-xs text-orange-900 dark:bg-orange-950 dark:text-orange-200">
                  Reprise d'une restauration déjà importée après rechargement : l'ancienne base n'est
                  plus disponible en mémoire. Terminez le test pour réactiver le poste.
                </div>
              )}

              <section>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                  Contenu de la sauvegarde
                </h3>
                <dl className="mt-3 grid gap-2 sm:grid-cols-3">
                  <Ligne libelle="Compte Admin" valeur={String(apercu.compteurs.admins)} />
                  <Ligne libelle="Employés" valeur={String(apercu.compteurs.employes)} />
                  <Ligne libelle="Postes" valeur={String(apercu.compteurs.postes)} />
                  <Ligne libelle="Badges" valeur={String(apercu.compteurs.badges)} />
                  <Ligne libelle="Biométries" valeur={String(apercu.compteurs.biometries)} />
                  <Ligne libelle="Pointages" valeur={String(apercu.compteurs.pointages)} />
                  <Ligne libelle="À synchroniser" valeur={String(apercu.compteurs.enAttente)} />
                  <Ligne libelle="En erreur" valeur={String(apercu.compteurs.enErreur)} />
                  <Ligne libelle="Utilisateurs" valeur={String(apercu.compteurs.utilisateurs)} />
                </dl>
              </section>

              {apercu.anomalies.length > 0 && (
                <section className="rounded-lg bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
                  <h3 className="flex items-center gap-2 font-semibold">
                    <AlertIcon className="size-4" aria-hidden="true" />
                    Anomalies bloquantes
                  </h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                    {apercu.anomalies.map(anomalie => (
                      <li key={anomalie}>{anomalie}</li>
                    ))}
                  </ul>
                </section>
              )}

              {apercu.avertissements.length > 0 && (
                <section className="rounded-lg bg-orange-50 p-4 text-sm text-orange-900 dark:bg-orange-950 dark:text-orange-200">
                  <h3 className="font-semibold">Points à vérifier</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                    {apercu.avertissements.map(avertissement => (
                      <li key={avertissement}>{avertissement}</li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="space-y-4">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                  Google Sheet de cette configuration
                </h3>
                <label className="block">
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-200">
                    Lien ou identifiant du Google Sheet
                  </span>
                  <input
                    type="text"
                    value={lien}
                    onChange={evenement => setLien(evenement.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/1AbC…/edit"
                    disabled={enCours}
                    className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-200">
                    Nom de l'onglet (feuille)
                  </span>
                  <input
                    type="text"
                    value={onglet}
                    onChange={evenement => setOnglet(evenement.target.value)}
                    placeholder="Sheet1"
                    disabled={enCours}
                    className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-medium text-gray-700 dark:text-gray-200">
                    Type d'appareil
                  </span>
                  <select
                    value={typeAppareil}
                    onChange={evenement => setTypeAppareil(evenement.target.value as TypeAppareil)}
                    disabled={enCours}
                    className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    {APPAREILS.map(appareil => (
                      <option key={appareil.valeur} value={appareil.valeur}>
                        {appareil.libelle}
                      </option>
                    ))}
                  </select>
                </label>
                {spreadsheetId && (
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Compte de service à partager :{" "}
                    <code className="break-all font-mono">
                      {configPublic?.compte_service || "lecture en cours…"}
                    </code>
                  </p>
                )}
                {configPublic?.mode_test && (
                  <p className="rounded-lg bg-red-100 p-2 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-200">
                    <AlertIcon className="mr-1 inline size-4" aria-hidden="true" />
                    Mode test local actif : le test ne peut pas prouver une écriture réelle dans le
                    classeur.
                  </p>
                )}
              </section>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4 dark:border-gray-800">
                <button
                  type="button"
                  onClick={choisirAutreFichier}
                  disabled={enCours}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  Choisir un autre fichier
                </button>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={demanderFermeture}
                    disabled={enCours}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={testerEtRestaurer}
                    disabled={enCours || !apercu.conforme}
                    className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                  >
                    {occupe === "test"
                      ? "Test du Google Sheet…"
                      : "Tester le Google Sheet et restaurer"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        ouvert={confirmerAbandon}
        titre="Abandonner la restauration"
        message={
          snapshotDisponible
            ? "La base locale a déjà été remplacée par la sauvegarde importée. Abandonner remettra la base d'avant l'import : aucun changement ne sera appliqué."
            : "La base importée restera en attente et le poste ne sera pas utilisable avant un test réussi. Continuer ?"
        }
        confirmation="Abandonner"
        onConfirmer={abandonner}
        onAnnuler={() => setConfirmerAbandon(false)}
      />
    </>,
    document.body,
  );
}
