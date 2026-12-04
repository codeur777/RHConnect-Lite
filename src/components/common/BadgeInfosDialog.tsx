import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../../context/toast";
import { CloseLineIcon } from "../../icons";
import { genererQr } from "../../lib/qr";
import type { Employe } from "../../lib/employes";
import BadgeCarte from "./BadgeCarte";

interface Props {
  employe: Employe | null;
  onFermer: () => void;
}

/** Consultation Admin du badge et du statut biométrique de l'employé. */
export default function BadgeInfosDialog({ employe, onFermer }: Props) {
  const toast = useToast();
  const [qr, setQr] = useState("");
  const boutonFermer = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!employe?.payload_qr) {
      setQr("");
      return;
    }
    let actif = true;
    genererQr(employe.payload_qr)
      .then(data => {
        if (actif) setQr(data);
      })
      .catch(erreur => {
        if (actif) toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
      });
    return () => {
      actif = false;
    };
  }, [employe, toast]);

  useEffect(() => {
    if (!employe) return;
    boutonFermer.current?.focus();
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    return () => document.removeEventListener("keydown", gererTouche);
  }, [employe, onFermer]);

  if (!employe) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget) onFermer();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="badge-infos-titre"
        className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="badge-infos-titre" className="text-xl font-semibold text-gray-900 dark:text-white">
              Informations du badge
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {employe.prenom} {employe.nom} · {employe.email}
            </p>
          </div>
          <button
            ref={boutonFermer}
            type="button"
            onClick={onFermer}
            aria-label="Fermer les informations"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <dl className="grid gap-2 text-sm text-gray-600 dark:text-gray-300 sm:grid-cols-2">
            <div><dt className="font-medium">Poste</dt><dd>{employe.poste_libelle || "Sans poste"}</dd></div>
            <div>
              <dt className="font-medium">Visage</dt>
              <dd
                className={
                  employe.visage_enregistre && !employe.visage_lisible
                    ? "font-medium text-red-600 dark:text-red-400"
                    : undefined
                }
              >
                {employe.visage_enregistre
                  ? employe.visage_lisible
                    ? "enregistré"
                    : "illisible (réinitialisation requise)"
                  : "non enregistré"}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Empreinte</dt>
              <dd
                className={
                  employe.empreinte_enregistre && !employe.empreinte_lisible
                    ? "font-medium text-red-600 dark:text-red-400"
                    : undefined
                }
              >
                {employe.empreinte_enregistre
                  ? employe.empreinte_lisible
                    ? "enregistrée"
                    : "illisible (réinitialisation requise)"
                  : "non enregistrée"}
              </dd>
            </div>
            <div><dt className="font-medium">Badge</dt><dd>{employe.badge_present ? "présent" : "absent"}</dd></div>
            <div>
              <dt className="font-medium">Compte</dt>
              <dd>{employe.actif ? "actif" : "désactivé"}</dd>
            </div>
          </dl>

          <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
              Photo de référence
            </p>
            {employe.photo ? (
              <img
                src={employe.photo}
                alt={`Photo de ${employe.prenom} ${employe.nom}`}
                className="mt-2 aspect-[4/3] w-full max-w-xs rounded-lg object-cover"
              />
            ) : (
              <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                Aucune photo enregistrée. Modifiez l'employé pour en ajouter une : elle est
                nécessaire à la vérification des pointages badge.
              </p>
            )}
          </div>

          {qr ? (
            <BadgeCarte
              compact
              prenom={employe.prenom}
              nom={employe.nom}
              matricule={employe.matricule}
              qr={qr}
              payloadQr={employe.payload_qr || ""}
            />
          ) : (
            <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              Aucun QR associé à cet employé.
            </p>
          )}

          <p className="text-xs text-gray-500 dark:text-gray-400">
            L'enrôlement du visage et de l'empreinte se fait depuis la liste des employés, avec le
            bouton « Enregistrer la biométrie ».
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
