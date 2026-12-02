import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../../context/toast";
import { CloseLineIcon, FingerprintIcon, UserCircleIcon } from "../../icons";
import { enregistrerBiometrie, type ModeleBiometrie } from "../../lib/biometrie";
import { capturerTemplatesEnrolement, testerAgent } from "../../lib/empreinte";
import type { Employe } from "../../lib/employes";
import { capturerModeleVisage } from "../../lib/visage";

interface Props {
  employe: Employe | null;
  onFermer: () => void;
  /** Recharge la liste après un enrôlement réussi. */
  onEnrole: () => Promise<void> | void;
}

type Methode = "visage" | "empreinte";

/**
 * Enrôlement biométrique réservé à l'Admin, depuis la ligne de l'employé.
 * Chaque modalité déjà enregistrée est grisée ; l'employé peut être créé sans
 * biométrie puis complété plus tard.
 */
export default function EnrolementBiometrieDialog({ employe, onFermer, onEnrole }: Props) {
  const toast = useToast();
  const [visage, setVisage] = useState(false);
  const [empreinte, setEmpreinte] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const [consigne, setConsigne] = useState("");
  const [apercuCamera, setApercuCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!employe) return;
    setVisage(Boolean(employe.visage_enregistre));
    setEmpreinte(Boolean(employe.empreinte_enregistre));
    setConsigne("");
    setApercuCamera(false);
  }, [employe]);

  useEffect(() => {
    if (!employe) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    return () => document.removeEventListener("keydown", gererTouche);
  }, [employe, occupe, onFermer]);

  if (!employe) return null;

  const complet = visage && empreinte;

  async function enroller(methode: Methode) {
    if (!employe || occupe) return;
    if ((methode === "visage" && visage) || (methode === "empreinte" && empreinte)) return;

    setOccupe(true);
    setConsigne("Préparation de la biométrie…");
    try {
      let modele: ModeleBiometrie;
      if (methode === "visage") {
        setApercuCamera(true);
        setConsigne("Enrôlement facial : suivez les trois consignes affichées.");
        modele = await capturerModeleVisage(setConsigne, videoRef.current);
      } else {
        const sante = await testerAgent();
        if (!sante.ok) throw new Error(`Lecteur indisponible : ${sante.message}`);
        setConsigne("Enrôlement : posez trois fois le même doigt sur le lecteur.");
        const capture = await capturerTemplatesEnrolement();
        modele = {
          type: "empreinte",
          templates: capture.templates,
          lecteurId: capture.lecteur_id,
        };
      }

      setConsigne("Chiffrement et enregistrement du modèle…");
      await enregistrerBiometrie({ utilisateurId: employe.id, modele });

      const visageApres = visage || methode === "visage";
      const empreinteApres = empreinte || methode === "empreinte";
      setVisage(visageApres);
      setEmpreinte(empreinteApres);

      const libelle = methode === "visage" ? "Visage" : "Empreinte";
      toast.succes(
        visageApres && empreinteApres
          ? `${libelle} enregistré. Biométrie complète : le badge seul pourra valider les pointages.`
          : `${libelle} enregistré. Il reste ${
              visageApres ? "l'empreinte" : "le visage"
            } à enregistrer.`,
      );
      await onEnrole();
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
      setApercuCamera(false);
      setConsigne("");
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !occupe) onFermer();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="enrolement-biometrie-titre"
        className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="enrolement-biometrie-titre" className="text-xl font-semibold text-gray-900 dark:text-white">
              Enregistrer la biométrie
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {employe.prenom} {employe.nom} · {employe.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            disabled={occupe}
            aria-label="Fermer l'enrôlement biométrique"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          Choisissez la modalité à enregistrer. Une modalité déjà enregistrée est grisée ; elle ne peut
          pas être remplacée ici. Le badge seul n'est autorisé que lorsque le visage ET l'empreinte sont
          présents.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={visage || occupe}
            onClick={() => enroller("visage")}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-indigo-600"
          >
            <UserCircleIcon className="size-5" aria-hidden="true" />
            {visage ? "Visage déjà enregistré" : "Enregistrer le visage"}
          </button>
          <button
            type="button"
            disabled={empreinte || occupe}
            onClick={() => enroller("empreinte")}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700 dark:disabled:hover:bg-gray-800"
          >
            <FingerprintIcon className="size-5" aria-hidden="true" />
            {empreinte ? "Empreinte déjà enregistrée" : "Enregistrer l'empreinte"}
          </button>
        </div>

        {complet && (
          <p className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Biométrie complète : le badge seul peut désormais valider les pointages de cet employé.
          </p>
        )}

        <button
          type="button"
          onClick={onFermer}
          disabled={occupe}
          className="mt-5 w-full rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 disabled:opacity-40 dark:border-gray-700 dark:text-gray-400"
        >
          Fermer
        </button>
      </div>

      <div
        className={
          apercuCamera
            ? "fixed bottom-6 left-6 z-[95] w-64 overflow-hidden rounded-2xl bg-gray-900 p-2 text-white shadow-2xl"
            : "hidden"
        }
        aria-hidden={!apercuCamera}
      >
        <video
          ref={videoRef}
          className="aspect-video w-full rounded-lg bg-black object-cover"
          muted
          playsInline
          autoPlay
        />
        <p className="mt-2 text-xs font-medium">
          Caméra faciale en direct{consigne ? ` — ${consigne}` : ""}
        </p>
      </div>

      {occupe && consigne && (
        <div className="pointer-events-none fixed inset-0 z-[96] flex items-center justify-center bg-black/40 p-4">
          <div className="rounded-2xl bg-gray-900 px-6 py-5 text-center text-white shadow-xl">
            <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            <p className="text-sm font-medium">{consigne}</p>
            <p className="mt-1 text-xs text-gray-300">Aucune image ni photo n'est enregistrée.</p>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
