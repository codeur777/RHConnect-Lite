import { useRef, useState, type ChangeEvent } from "react";
import { CameraIcon, CloseLineIcon } from "../../icons";
import { redimensionnerPhoto } from "../../lib/photo";
import PhotoCameraDialog from "./PhotoCameraDialog";

interface Props {
  /** Photo sélectionnée (data URL) ou null. */
  photo: string | null;
  onChange: (photo: string) => void;
  /** Libellé du champ ; la photo de référence est obligatoire à la création. */
  libelle?: string;
  aide?: string;
  disabled?: boolean;
  /** À la modification, retirer la photo n'est pas proposé : elle reste obligatoire. */
  permettreRetrait?: boolean;
}

/**
 * Champ photo commun : import d'un fichier ou prise de vue à la caméra.
 * L'image est systématiquement compressée avant d'être transmise au parent.
 */
export default function ChampPhoto({
  photo,
  onChange,
  libelle = "Photo de référence",
  aide = "Importez une photo nette du visage ou prenez-la avec la caméra. Elle sert à vérifier les pointages badge.",
  disabled = false,
  permettreRetrait = true,
}: Props) {
  const fichierRef = useRef<HTMLInputElement | null>(null);
  const [cameraOuverte, setCameraOuverte] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState("");

  const messageErreur = (probleme: unknown) =>
    probleme instanceof Error ? probleme.message : String(probleme);

  const importer = async (evenement: ChangeEvent<HTMLInputElement>) => {
    const fichier = evenement.target.files?.[0];
    evenement.target.value = "";
    if (!fichier) return;
    if (!fichier.type.startsWith("image/")) {
      setErreur("Choisissez un fichier image (JPEG, PNG ou WebP).");
      return;
    }
    setOccupe(true);
    setErreur("");
    try {
      onChange(await redimensionnerPhoto(fichier));
    } catch (probleme) {
      setErreur(messageErreur(probleme));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800/40 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
            {libelle} <span className="text-red-500">*</span>
          </p>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{aide}</p>
        </div>
        {photo && permettreRetrait && (
          <button
            type="button"
            onClick={() => onChange("")}
            disabled={disabled || occupe}
            className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline disabled:opacity-40 dark:text-red-400"
          >
            <CloseLineIcon className="size-4" aria-hidden="true" />
            Retirer
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
          {photo ? (
            <img src={photo} alt="Photo de référence" className="size-full object-cover" />
          ) : (
            <CameraIcon className="size-8 text-gray-300 dark:text-gray-600" aria-hidden="true" />
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            ref={fichierRef}
            type="file"
            accept="image/*"
            onChange={importer}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fichierRef.current?.click()}
            disabled={disabled || occupe}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            {occupe ? "Traitement…" : "Importer un fichier"}
          </button>
          <button
            type="button"
            onClick={() => setCameraOuverte(true)}
            disabled={disabled || occupe}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <CameraIcon className="size-4" aria-hidden="true" />
            Prendre une photo
          </button>
        </div>
      </div>

      {erreur && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          {erreur}
        </p>
      )}

      <PhotoCameraDialog
        ouvert={cameraOuverte}
        titre="Prendre la photo de référence"
        consigne="Cadrez le visage de face, dans une zone bien éclairée."
        onCapture={photoCapturee => {
          onChange(photoCapturee);
          setErreur("");
          setCameraOuverte(false);
        }}
        onFermer={() => setCameraOuverte(false)}
      />
    </div>
  );
}
