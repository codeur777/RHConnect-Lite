import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CameraIcon, CloseLineIcon } from "../../icons";
import { capturerPhotoVideo } from "../../lib/photo";

interface Props {
  ouvert: boolean;
  titre: string;
  consigne: string;
  /** Message affiché quand la photo est indispensable (ex. pointage badge). */
  messageObligatoire?: string;
  /** Lance automatiquement la capture après un compte à rebours (pointage). */
  captureAutomatique?: boolean;
  onCapture: (photo: string) => void | Promise<void>;
  onFermer: () => void;
}

type Statut = "demarrage" | "camera" | "apercu" | "erreur";

/** Fenêtre caméra commune : photo de référence employé et capture de pointage. */
export default function PhotoCameraDialog({
  ouvert,
  titre,
  consigne,
  messageObligatoire,
  captureAutomatique = false,
  onCapture,
  onFermer,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fluxRef = useRef<MediaStream | null>(null);
  const captureRef = useRef(false);
  const [statut, setStatut] = useState<Statut>("demarrage");
  const [photo, setPhoto] = useState<string | null>(null);
  const [erreur, setErreur] = useState("");
  const [compte, setCompte] = useState(0);
  const [cycle, setCycle] = useState(0);
  const [occupe, setOccupe] = useState(false);

  const fermerFlux = useCallback(() => {
    for (const piste of fluxRef.current?.getTracks() ?? []) piste.stop();
    fluxRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const capturer = useCallback(async () => {
    if (captureRef.current) return;
    captureRef.current = true;
    setOccupe(true);
    setErreur("");
    try {
      const video = videoRef.current;
      if (!video) throw new Error("Caméra indisponible.");
      setPhoto(await capturerPhotoVideo(video));
      setStatut("apercu");
    } catch (probleme) {
      setErreur(probleme instanceof Error ? probleme.message : String(probleme));
      setStatut("erreur");
    } finally {
      captureRef.current = false;
      setOccupe(false);
    }
  }, []);

  const demarrer = useCallback(async () => {
    setStatut("demarrage");
    setPhoto(null);
    setErreur("");
    setCompte(0);
    fermerFlux();

    if (!navigator.mediaDevices?.getUserMedia) {
      setErreur("Caméra indisponible : utilisez un navigateur récent en HTTPS.");
      setStatut("erreur");
      return;
    }

    try {
      let flux: MediaStream;
      try {
        flux = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "user" }, width: 640, height: 480 },
          audio: false,
        });
      } catch {
        /* Certains postes n'ont qu'une seule caméra : deuxième essai sans contrainte. */
        flux = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 480 },
          audio: false,
        });
      }
      fluxRef.current = flux;
      const video = videoRef.current;
      if (!video) throw new Error("Caméra indisponible.");
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.srcObject = flux;
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error("Flux vidéo illisible."));
      });
      await video.play();
      setStatut("camera");
    } catch (probleme) {
      fermerFlux();
      setErreur(
        probleme instanceof Error
          ? probleme.message
          : "La caméra n'a pas pu démarrer.",
      );
      setStatut("erreur");
    }
  }, [fermerFlux]);

  useEffect(() => {
    if (!ouvert) {
      fermerFlux();
      return;
    }
    void demarrer();
    return () => fermerFlux();
  }, [ouvert, cycle, demarrer, fermerFlux]);

  /* Compte à rebours de la capture automatique. */
  useEffect(() => {
    if (!ouvert || !captureAutomatique || statut !== "camera") return;
    setCompte(3);
    let restant = 3;
    const intervalle = window.setInterval(() => {
      restant -= 1;
      setCompte(restant);
      if (restant <= 0) {
        window.clearInterval(intervalle);
        void capturer();
      }
    }, 1000);
    return () => window.clearInterval(intervalle);
  }, [ouvert, captureAutomatique, statut, cycle, capturer]);

  useEffect(() => {
    if (!ouvert) return;
    const gererTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape" && !occupe) onFermer();
    };
    document.addEventListener("keydown", gererTouche);
    return () => document.removeEventListener("keydown", gererTouche);
  }, [ouvert, occupe, onFermer]);

  if (!ouvert) return null;

  const valider = async () => {
    if (!photo || occupe) return;
    setOccupe(true);
    try {
      await onCapture(photo);
    } catch (probleme) {
      setErreur(probleme instanceof Error ? probleme.message : String(probleme));
      setStatut("erreur");
    } finally {
      setOccupe(false);
    }
  };

  const reprendre = () => {
    setPhoto(null);
    setStatut("camera");
    setCycle(valeur => valeur + 1);
  };

  const relancer = () => {
    setCycle(valeur => valeur + 1);
  };

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-start justify-center overflow-y-auto bg-black/70 p-4 py-8">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="photo-camera-titre"
        className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl dark:bg-gray-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="photo-camera-titre"
              className="flex items-center gap-2 text-xl font-semibold text-gray-900 dark:text-white"
            >
              <CameraIcon className="size-5" aria-hidden="true" />
              {titre}
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{consigne}</p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            disabled={occupe}
            aria-label="Fermer la caméra"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-800"
          >
            <CloseLineIcon className="size-5" aria-hidden="true" />
          </button>
        </div>

        {messageObligatoire && (
          <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            {messageObligatoire}
          </p>
        )}

        <div className="relative mt-4 overflow-hidden rounded-xl bg-gray-950">
          <video
            ref={videoRef}
            className={`aspect-[4/3] w-full object-cover ${
              statut === "camera" || statut === "demarrage" ? "" : "hidden"
            }`}
            aria-label="Aperçu de la caméra"
          />
          {photo && (
            <img
              src={photo}
              alt="Photo capturée"
              className="aspect-[4/3] w-full object-cover"
            />
          )}
          {statut === "demarrage" && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-white">
              Démarrage de la caméra…
            </div>
          )}
          {captureAutomatique && statut === "camera" && compte > 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-center text-white">
              <span className="text-sm font-medium">Patientez, capture de votre photo</span>
              <span className="text-6xl font-bold tabular-nums">{compte}</span>
              <span className="max-w-xs text-xs">
                Restez face à la caméra jusqu'à la fin du compte à rebours.
              </span>
            </div>
          )}
        </div>

        {statut === "erreur" && (
          <div className="mt-4 space-y-3">
            <p className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
              {erreur || "La photo n'a pas pu être capturée."}
            </p>
            {messageObligatoire && (
              <p className="text-sm font-medium text-red-700 dark:text-red-300">
                Le pointage n'a pas été enregistré.
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={relancer}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
              >
                Réessayer
              </button>
              <button
                type="button"
                onClick={onFermer}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
              >
                Fermer
              </button>
            </div>
          </div>
        )}

        {statut !== "erreur" && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {statut === "apercu" ? (
              <>
                <button
                  type="button"
                  onClick={valider}
                  disabled={occupe}
                  className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {occupe ? "Enregistrement…" : "Valider cette photo"}
                </button>
                <button
                  type="button"
                  onClick={reprendre}
                  disabled={occupe}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  Reprendre la photo
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void capturer()}
                disabled={occupe || statut !== "camera"}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Capturer la photo
              </button>
            )}
            <button
              type="button"
              onClick={onFermer}
              disabled={occupe}
              className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800"
            >
              Annuler
            </button>
          </div>
        )}

        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
          La photo reste sur ce poste et n'est jamais envoyée à Google Sheets. Une capture de
          pointage est supprimée dès que l'Administrateur l'a validée.
        </p>
      </div>
    </div>,
    document.body,
  );
}
