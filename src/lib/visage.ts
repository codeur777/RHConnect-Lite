/**
 * Biométrie faciale locale : modèles face-api servis depuis `public/`, guidage
 * en trois poses et détection de vivacité par angle de tête. Seuls les
 * descripteurs 128-D sont conservés (chiffrés par `biometrie.ts`) : aucune
 * image, aucune photo, aucun cadre vidéo n'est écrit sur le poste.
 */

import type { ModeleVisage } from "./biometrie";

const CHEMIN_MODELLES = "/models/face-api";
const TAILLE_ENTREE = 224;

type FaceApi = typeof import("face-api.js");
let faceApi: FaceApi | null = null;
let promesseModeles: Promise<void> | null = null;

async function obtenirFaceApi(): Promise<FaceApi> {
  if (!faceApi) faceApi = await import("face-api.js");
  return faceApi;
}

export function chargerModelesVisage(): Promise<void> {
  if (!promesseModeles) {
    promesseModeles = (async () => {
      const api = await obtenirFaceApi();
      await Promise.all([
        api.nets.tinyFaceDetector.loadFromUri(CHEMIN_MODELLES),
        api.nets.faceLandmark68Net.loadFromUri(CHEMIN_MODELLES),
        api.nets.faceRecognitionNet.loadFromUri(CHEMIN_MODELLES),
      ]);
    })().catch(erreur => {
      promesseModeles = null;
      throw erreur;
    });
  }
  return promesseModeles;
}

interface PointLandmark {
  x: number;
  y: number;
}

/** Angle approximatif du regard dans le plan horizontal, normalisé. */
function angleTete(landmarks: {
  getLeftEye(): PointLandmark[];
  getRightEye(): PointLandmark[];
  getNose(): PointLandmark[];
}): number {
  const oeilGauche = landmarks.getLeftEye();
  const oeilDroit = landmarks.getRightEye();
  const nez = landmarks.getNose();
  if (!oeilGauche.length || !oeilDroit.length || !nez.length) return Number.NaN;

  const moyenne = (points: PointLandmark[]): PointLandmark => ({
    x: points.reduce((somme, point) => somme + point.x, 0) / points.length,
    y: points.reduce((somme, point) => somme + point.y, 0) / points.length,
  });
  const gauche = moyenne(oeilGauche);
  const droit = moyenne(oeilDroit);
  const centre = { x: (gauche.x + droit.x) / 2, y: (gauche.y + droit.y) / 2 };
  const ecart = Math.hypot(droit.x - gauche.x, droit.y - gauche.y);
  if (ecart < 8) return Number.NaN;
  return (nez[0].x - centre.x) / ecart;
}

interface Capture {
  descripteur: number[];
  angle: number;
}

async function ouvrirCamera(videoExterne?: HTMLVideoElement | null): Promise<{
  video: HTMLVideoElement;
  flux: MediaStream;
  fermer: () => void;
}> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Caméra indisponible. Utilisez le navigateur de l'appareil en HTTPS.");
  }
  const flux = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
  const video = videoExterne ?? document.createElement("video");
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.srcObject = flux;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Flux vidéo illisible."));
  });
  await video.play();
  return {
    video,
    flux,
    fermer: () => {
      for (const piste of flux.getTracks()) piste.stop();
      video.srcObject = null;
      if (!videoExterne) video.remove();
    },
  };
}

async function detecter(api: FaceApi, video: HTMLVideoElement): Promise<Capture | null> {
  const resultat = await api.detectSingleFace(video, new api.TinyFaceDetectorOptions({ inputSize: TAILLE_ENTREE }))
    .withFaceLandmarks()
    .withFaceDescriptor()
    .run();
  if (!resultat) return null;
  return {
    descripteur: Array.from(resultat.descriptor),
    angle: angleTete(resultat.landmarks),
  };
}

const POSES_ENROLEMENT = [
  { consigne: "Regardez droit vers la caméra", min: -0.09, max: 0.09 },
  {
    consigne: "Tournez votre visage pour montrer la partie gauche de votre visage",
    min: -0.32,
    max: -0.11,
  },
  {
    consigne: "Tournez votre visage pour montrer la partie droite de votre visage",
    min: 0.11,
    max: 0.32,
  },
] as const;

/**
 * Enrôlement : trois poses distinctes avec vivacité. La fonction échoue si les
 * angles observés ne sont pas suffisamment différents (une photo ne peut pas
 * satisfaire la consigne). Retourne uniquement 3 descripteurs 128-D.
 */
export async function capturerModeleVisage(
  onEtape: (consigne: string) => void,
  video?: HTMLVideoElement | null,
): Promise<ModeleVisage> {
  await chargerModelesVisage();
  const api = await obtenirFaceApi();
  const camera = await ouvrirCamera(video);
  try {
    const descripteurs: number[][] = [];
    const angles: number[] = [];

    for (const pose of POSES_ENROLEMENT) {
      onEtape(pose.consigne);
      const debut = Date.now();
      let capture: Capture | null = null;
      while (Date.now() - debut < 15_000) {
        const detectee = await detecter(api, camera.video);
        if (
          detectee &&
          detectee.descripteur.length === 128 &&
          Number.isFinite(detectee.angle) &&
          detectee.angle >= pose.min &&
          detectee.angle <= pose.max
        ) {
          capture = detectee;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 180));
      }
      if (!capture) throw new Error(`Pose non validée : ${pose.consigne}. Réessayez.`);
      descripteurs.push(capture.descripteur);
      angles.push(Number(capture.angle.toFixed(4)));
    }

    const amplitude = Math.max(...angles) - Math.min(...angles);
    if (amplitude < 0.2) throw new Error("Vivacité insuffisante : les trois poses sont trop proches.");

    return { type: "visage", descripteurs, angles };
  } finally {
    camera.fermer();
  }
}

/**
 * Vérification avec vivacité : un défi de pose aléatoire (gauche ou droite)
 * doit être exécuté avant la capture du descripteur de face. Une photo statique
 * ne peut pas produire ce mouvement d'amplitude suffisante. Aucune image n'est
 * conservée.
 */
export async function capturerDescripteurVerification(
  onEtape: (consigne: string) => void,
  video?: HTMLVideoElement | null,
): Promise<number[]> {
  await chargerModelesVisage();
  const api = await obtenirFaceApi();
  const camera = await ouvrirCamera(video);

  try {
    const direction =
      crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 0 ? "gauche" : "droite";
    const signe = direction === "gauche" ? -1 : 1;

    onEtape(
      `Vivacité : tournez votre visage pour montrer la partie ${direction} de votre visage`,
    );
    const debutDefi = Date.now();
    let angleDefi: number | null = null;
    while (Date.now() - debutDefi < 20_000) {
      const capture = await detecter(api, camera.video);
      if (
        capture &&
        capture.descripteur.length === 128 &&
        Number.isFinite(capture.angle) &&
        Math.sign(capture.angle) === signe &&
        Math.abs(capture.angle) >= 0.18
      ) {
        angleDefi = capture.angle;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 180));
    }
    if (angleDefi === null) {
      throw new Error(
        "Vivacité non validée : montrez clairement la partie gauche ou droite demandée, puis réessayez.",
      );
    }

    onEtape("Revenez face à la caméra");
    const debutNeutre = Date.now();
    while (Date.now() - debutNeutre < 15_000) {
      const capture = await detecter(api, camera.video);
      if (
        capture &&
        capture.descripteur.length === 128 &&
        Number.isFinite(capture.angle) &&
        Math.abs(capture.angle) <= 0.1 &&
        Math.abs(angleDefi - capture.angle) >= 0.12
      ) {
        return capture.descripteur;
      }
      await new Promise(resolve => setTimeout(resolve, 180));
    }
    throw new Error("Retour de face non détecté. Réessayez.");
  } finally {
    camera.fermer();
  }
}
