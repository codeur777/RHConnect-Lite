/**
 * Scan réel du badge QR : détecteur natif quand il existe, décodeur logiciel
 * jsQR en repli. Le flux caméra est toujours libéré, et l'aperçu peut être
 * fourni par l'interface pour que la personne voie réellement le scan.
 */

interface DetecteurNatif {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}

type ConstructeurDetecteur = new (options: { formats: string[] }) => DetecteurNatif;

type DecodeurJsQr = (
  donnees: Uint8ClampedArray,
  largeur: number,
  hauteur: number,
) => { data: string } | null;

let promesseJsQr: Promise<DecodeurJsQr> | null = null;

/* L'API BarcodeDetector n'est pas encore dans toutes les définitions TypeScript DOM. */
function detecteurDisponible(): ConstructeurDetecteur | null {
  const constructeur = (
    globalThis as unknown as { BarcodeDetector?: ConstructeurDetecteur }
  ).BarcodeDetector;
  return typeof constructeur === "function" ? constructeur : null;
}

async function obtenirJsQr(): Promise<DecodeurJsQr> {
  if (!promesseJsQr) {
    promesseJsQr = import("jsqr").then(module => module.default as DecodeurJsQr);
  }
  return promesseJsQr;
}

export function scanQrDisponible(): boolean {
  return (
    detecteurDisponible() !== null ||
    (typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia)
  );
}

function estChargeRhcl(valeur: string): boolean {
  const segments = valeur.trim().split(":");
  if (segments[0] !== "RHCL" || segments.length > 3) return false;
  return /^[A-Za-z0-9_-]{20,100}$/.test(segments[segments.length - 1]);
}

async function decoderAvecJsQr(video: HTMLVideoElement): Promise<string | null> {
  if (!video.videoWidth || !video.videoHeight) return null;
  const jsQr = await obtenirJsQr();
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const contexte = canvas.getContext("2d", { willReadFrequently: true });
  if (!contexte) return null;
  contexte.drawImage(video, 0, 0, canvas.width, canvas.height);
  const image = contexte.getImageData(0, 0, canvas.width, canvas.height);
  const resultat = jsQr(image.data, image.width, image.height);
  return resultat?.data ?? null;
}

/**
 * Ouvre la caméra, détecte le premier badge RHCL valide et libère toujours le
 * flux vidéo. Le navigateur doit être en HTTPS (ou localhost).
 */
export async function scannerBadgeQr(options: {
  signal?: AbortSignal;
  onEtape?: (message: string) => void;
  video?: HTMLVideoElement | null;
} = {}): Promise<string> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Caméra indisponible sur ce poste. Saisissez la chaîne du badge manuellement.");
  }

  const natif = detecteurDisponible();
  const detecteur = natif ? new natif({ formats: ["qr_code"] }) : null;
  const flux = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
  const videoExterne = options.video ?? null;
  const video = videoExterne ?? document.createElement("video");
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.srcObject = flux;

  try {
    options.onEtape?.("Caméra ouverte, placez le badge dans le cadre…");
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("Flux vidéo illisible."));
    });
    await video.play();

    while (!options.signal?.aborted) {
      let valeur: string | null = null;
      if (detecteur) {
        const resultats = await detecteur.detect(video);
        valeur = resultats.map(resultat => resultat.rawValue).find(estChargeRhcl) ?? null;
      } else {
        const decode = await decoderAvecJsQr(video);
        if (decode && estChargeRhcl(decode)) valeur = decode;
      }
      if (valeur) {
        options.onEtape?.("Badge détecté.");
        return valeur.trim();
      }
      await new Promise(resolve => setTimeout(resolve, 220));
    }
    throw new Error("Scan annulé.");
  } finally {
    for (const piste of flux.getTracks()) piste.stop();
    video.srcObject = null;
    if (!videoExterne) video.remove();
  }
}
