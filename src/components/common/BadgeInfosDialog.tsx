import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../../context/toast";
import { CloseLineIcon, RefreshIcon } from "../../icons";
import { genererQr } from "../../lib/qr";
import { regenererCodeActivation, type Employe } from "../../lib/employes";
import BadgeCarte from "./BadgeCarte";
import ConfirmDialog from "./ConfirmDialog";

interface Props {
  employe: Employe | null;
  onFermer: () => void;
}

/** Consultation Admin du badge et du code, avec régénération sûre du code perdu. */
export default function BadgeInfosDialog({ employe, onFermer }: Props) {
  const toast = useToast();
  const [qr, setQr] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState(false);
  const [occupe, setOccup] = useState(false);
  const boutonFermer = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!employe?.payload_qr) {
      setQr("");
      setCode(null);
      return;
    }
    let actif = true;
    setCode(null);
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
      if (evenement.key === "Escape" && !confirmation) onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    return () => document.removeEventListener("keydown", gererTouche);
  }, [employe, confirmation, onFermer]);

  if (!employe) return null;

  const regenerer = async () => {
    setOccup(true);
    try {
      const nouveauCode = await regenererCodeActivation(employe.id);
      setCode(nouveauCode);
      toast.attention(
        `Nouveau code ${nouveauCode} généré. L'ancien code n'est plus valide ; remettez le nouveau en main propre.`,
      );
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccup(false);
      setConfirmation(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-10"
      onMouseDown={evenement => {
        if (evenement.target === evenement.currentTarget && !confirmation) onFermer();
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
            <div><dt className="font-medium">Biométrie</dt><dd>{employe.statut_biometrie}</dd></div>
            <div><dt className="font-medium">Badge</dt><dd>{employe.badge_present ? "présent" : "absent"}</dd></div>
            <div>
              <dt className="font-medium">Compte</dt>
              <dd>{employe.actif ? "actif" : "désactivé"}</dd>
            </div>
          </dl>

          {qr ? (
            <BadgeCarte
              compact
              prenom={employe.prenom}
              nom={employe.nom}
              matricule={employe.matricule}
              qr={qr}
              codeActivation={code}
              payloadQr={employe.payload_qr || ""}
            />
          ) : (
            <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              Aucun QR associé à cet employé.
            </p>
          )}

          <button
            type="button"
            onClick={() => setConfirmation(true)}
            disabled={occupe}
            className="inline-flex items-center gap-2 rounded-lg border border-orange-300 px-4 py-2 text-sm font-medium text-orange-800 hover:bg-orange-50 disabled:opacity-50 dark:border-orange-800 dark:text-orange-200 dark:hover:bg-orange-950"
          >
            <RefreshIcon className="size-4" aria-hidden="true" />
            Générer un nouveau code d'activation
          </button>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Le code initial n'est conservé que sous forme d'empreinte : il ne peut pas être réaffiché.
            La régénération crée un nouveau code valide et invalide l'ancien.
          </p>
        </div>
      </div>

      <ConfirmDialog
        ouvert={confirmation}
        titre="Régénérer le code d'activation ?"
        message={`Un nouveau code sera généré pour ${employe.prenom} ${employe.nom}. L'ancien code deviendra invalide.`}
        confirmation="Régénérer le code"
        ton="neutre"
        onConfirmer={regenerer}
        onAnnuler={() => setConfirmation(false)}
      />
    </div>,
    document.body,
  );
}
