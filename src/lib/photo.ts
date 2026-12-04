/**
 * Photos de référence des employés et captures de pointage.
 *
 * Les images sont compressées dans le navigateur avant stockage local : une
 * photo de référence ne doit pas dépasser quelques dizaines de kilo-octets,
 * car elle est conservée dans SQLite (OPFS) et sauvegardée avec la base.
 */

/** Taille maximale d'une data URL stockée en base (environ 600 Ko binaires). */
export const PHOTO_MAX_CARACTERES = 800_000;

const PREFIXE_PHOTO = /^data:image\/(jpeg|png|webp);base64,/;

export function estPhotoValide(valeur: string | null | undefined): boolean {
  return (
    typeof valeur === "string" &&
    PREFIXE_PHOTO.test(valeur) &&
    valeur.length <= PHOTO_MAX_CARACTERES
  );
}

/** Compresse et redimensionne une image (fichier importé ou capture caméra). */
export async function redimensionnerPhoto(
  source: Blob | ImageBitmap,
  dimensionMax = 640,
  qualite = 0.72,
): Promise<string> {
  let bitmap: ImageBitmap | null = null;
  let image: HTMLImageElement | null = null;
  let url: string | null = null;

  try {
    if (source instanceof ImageBitmap) {
      bitmap = source;
    } else if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
    } else {
      url = URL.createObjectURL(source);
      image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error("Image illisible."));
        element.src = url!;
      });
    }

    const largeurSource = bitmap?.width ?? image!.naturalWidth;
    const hauteurSource = bitmap?.height ?? image!.naturalHeight;
    if (!largeurSource || !hauteurSource) throw new Error("Image vide.");

    const ratio = Math.min(1, dimensionMax / Math.max(largeurSource, hauteurSource));
    const largeur = Math.max(1, Math.round(largeurSource * ratio));
    const hauteur = Math.max(1, Math.round(hauteurSource * ratio));

    const canvas = document.createElement("canvas");
    canvas.width = largeur;
    canvas.height = hauteur;
    const contexte = canvas.getContext("2d");
    if (!contexte) throw new Error("Canvas indisponible dans ce navigateur.");
    contexte.drawImage(bitmap ?? image!, 0, 0, largeur, hauteur);

    const dataUrl = canvas.toDataURL("image/jpeg", qualite);
    if (!estPhotoValide(dataUrl)) {
      throw new Error("Photo trop volumineuse : rapprochez-vous et réessayez.");
    }
    return dataUrl;
  } finally {
    bitmap?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}

/** Capture une image depuis un flux vidéo déjà démarré. */
export async function capturerPhotoVideo(
  video: HTMLVideoElement,
  dimensionMax = 640,
  qualite = 0.72,
): Promise<string> {
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error("Flux vidéo illisible : la caméra n'a pas encore démarré.");
  }
  const ratio = Math.min(1, dimensionMax / Math.max(video.videoWidth, video.videoHeight));
  const largeur = Math.max(1, Math.round(video.videoWidth * ratio));
  const hauteur = Math.max(1, Math.round(video.videoHeight * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = largeur;
  canvas.height = hauteur;
  const contexte = canvas.getContext("2d");
  if (!contexte) throw new Error("Canvas indisponible dans ce navigateur.");
  contexte.drawImage(video, 0, 0, largeur, hauteur);
  const dataUrl = canvas.toDataURL("image/jpeg", qualite);
  if (!estPhotoValide(dataUrl)) {
    throw new Error("Photo trop volumineuse : rapprochez-vous et réessayez.");
  }
  return dataUrl;
}
