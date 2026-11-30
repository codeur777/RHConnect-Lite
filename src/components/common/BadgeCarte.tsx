import { useToast } from "../../context/toast";
import { CopyIcon } from "../../icons";

interface Props {
  prenom: string;
  nom: string;
  matricule?: string | null;
  qr: string;
  codeActivation: string | null;
  payloadQr: string;
  compact?: boolean;
}

/** Repli pour les navigateurs qui refusent l'API Clipboard sans gesture utilisateur. */
function copierTexteFallback(texte: string): boolean {
  const zone = document.createElement("textarea");
  zone.value = texte;
  zone.setAttribute("readonly", "");
  zone.style.position = "fixed";
  zone.style.opacity = "0";
  document.body.appendChild(zone);
  zone.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    zone.remove();
  }
}

/** Carte de remise du badge : copie du code d'activation et de l'image QR. */
export default function BadgeCarte({ prenom, nom, matricule, qr, codeActivation, payloadQr, compact }: Props) {
  const toast = useToast();

  const copierCode = async () => {
    if (!codeActivation) {
      toast.attention("Aucun code actif : générez un nouveau code d'activation.");
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Presse-papiers indisponible");
      await navigator.clipboard.writeText(codeActivation);
    } catch {
      if (!copierTexteFallback(codeActivation)) {
        toast.erreur("Copie impossible : sélectionnez le code manuellement.");
        return;
      }
    }
    toast.succes("Code d'activation copié dans le presse-papiers.");
  };

  const copierImage = async () => {
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        throw new Error("Copie d'image non prise en charge par ce navigateur.");
      }
      const reponse = await fetch(qr);
      const image = await reponse.blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      toast.succes("Image du badge copiée dans le presse-papiers.");
    } catch {
      toast.attention("Copie de l'image impossible : utilisez le clic droit sur le QR code.");
    }
  };

  return (
    <section
      className={`rounded-2xl border border-brand-200 bg-white dark:border-brand-900 dark:bg-gray-900 ${compact ? "p-4" : "p-6"}`}
    >
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
        Badge de {prenom} {nom}
      </h2>
      <div className={`mt-4 flex flex-col gap-6 ${compact ? "sm:items-start" : "sm:items-center"} sm:flex-row`}>
        <img
          src={qr}
          alt={`QR badge de ${prenom} ${nom}`}
          className="h-40 w-40 shrink-0 rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700"
        />
        <div className="min-w-0 flex-1 space-y-3 text-sm text-gray-600 dark:text-gray-300">
          <p>
            Matricule :{" "}
            <strong className="font-mono font-semibold text-gray-900 dark:text-white">
              {matricule || "—"}
            </strong>
          </p>
          <p>
            Code à saisir lors de la première soumission de la carte :{" "}
            <strong className="font-mono text-lg text-gray-900 dark:text-white">
              {codeActivation || "Code initial non réaffichable"}
            </strong>
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={copierCode}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-xs font-medium text-white hover:bg-brand-700"
            >
              <CopyIcon className="size-4" aria-hidden="true" />
              Copier le code d'activation
            </button>
            <button
              type="button"
              onClick={copierImage}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <CopyIcon className="size-4" aria-hidden="true" />
              Copier l'image du badge
            </button>
          </div>
          <p className="break-all font-mono text-xs">{payloadQr}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Le jeton du badge est conservé sous forme d'empreinte SHA-256 ; seul le QR et le code sont
            remis en main propre.
          </p>
        </div>
      </div>
    </section>
  );
}
