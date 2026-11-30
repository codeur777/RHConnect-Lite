"""Génère les icônes PWA de RHconnect Lite (aucune dépendance réseau)."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

RACINE = Path(__file__).resolve().parents[1] / "public" / "icons"
RACINE.mkdir(parents=True, exist_ok=True)

BLEU = (22, 43, 92)
BLEU_CLAIR = (70, 95, 255)
BLANC = (255, 255, 255)


def police(taille):
    for chemin in (
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ):
        if Path(chemin).exists():
            return ImageFont.truetype(chemin, taille)
    return ImageFont.load_default()


def dessiner(taille, maskable=False):
    image = Image.new("RGBA", (taille, taille), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    marge = int(taille * (0.18 if maskable else 0.04))
    rayon = int(taille * (0.22 if maskable else 0.18))
    draw.rounded_rectangle(
        (marge, marge, taille - marge, taille - marge),
        radius=rayon,
        fill=BLEU,
    )

    centre = taille / 2
    rayon_cadran = taille * (0.24 if maskable else 0.30)
    draw.ellipse(
        (centre - rayon_cadran, centre - rayon_cadran,
         centre + rayon_cadran, centre + rayon_cadran),
        outline=BLANC,
        width=max(2, int(taille * 0.028)),
    )
    draw.line(
        (centre, centre, centre, centre - rayon_cadran * 0.58),
        fill=BLANC,
        width=max(3, int(taille * 0.038)),
    )
    draw.line(
        (centre, centre, centre + rayon_cadran * 0.42, centre),
        fill=BLEU_CLAIR,
        width=max(3, int(taille * 0.032)),
    )

    font = police(int(taille * 0.105))
    texte = "RH"
    boite = draw.textbbox((0, 0), texte, font=font)
    draw.text(
        (centre - (boite[2] - boite[0]) / 2,
         centre + rayon_cadran * 0.52),
        texte,
        font=font,
        fill=BLANC,
    )
    return image


for taille, nom, maskable in (
    (192, "icon-192.png", False),
    (512, "icon-512.png", False),
    (512, "icon-maskable-512.png", True),
):
    dessiner(taille, maskable).save(RACINE / nom)
    print(f"Créé : {RACINE / nom}")
