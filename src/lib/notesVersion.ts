/**
 * Notes de version affichées dans le popup « Mettre à jour » avant toute mise à jour.
 *
 * Source partagée : `vite.config.ts` publie ce contenu dans `version.json` au build
 * pour que les anciennes versions installées lisent les nouveautés du serveur, et
 * l'application garde ce fichier embarqué comme repli hors connexion.
 */

export interface LivraisonNotes {
  version: string;
  notes: string[];
}

/** De la plus récente à la plus ancienne. */
export const NOTES_LIVRAISONS: LivraisonNotes[] = [
  {
    version: "1.2.21",
    notes: [
      "La synthèse (Employé ou Enseignant) ne s'affiche plus dans une fenêtre popup mais dans une véritable page dédiée de l'application (avec le menu latéral et un bouton « Retour aux pointages »).",
      "Depuis Pointages, le popup « Synthèse employé / Synthèse enseignant » reste affiché uniquement si le site possède les deux types ; après le choix, la page correspondante s'ouvre à l'adresse dédiée.",
      "Sur la page de synthèse, on peut passer directement de Synthèse Employé à Synthèse Enseignant par les onglets en haut (lorsque le site possède les deux types).",
    ],
  },
  {
    version: "1.2.20",
    notes: [
      "Paramètres : le bouton « Mettre à jour » ouvre désormais un popup présentant le contenu de la mise à jour avant de lancer quoi que ce soit.",
      "La mise à jour n'est appliquée qu'après un clic sur « Valider la mise à jour » dans le popup (bouton « Annuler » pour y renoncer).",
      "Pointages : nouveau bouton « Voir la synthèse » en haut à droite pour consulter la synthèse directement dans l'application web.",
      "Le choix « Synthèse employé / Synthèse enseignant » ne s'affiche que si le site possède réellement les deux types de postes (standard et flexible) ; sinon la synthèse correspondante s'ouvre directement.",
      "Synthèse Employé affichée avec ses 17 colonnes (arrivée, pause, reprise, départ, retards, heures travaillées) et Synthèse Enseignant par paires arrivée/départ avec blocs regroupés par Date et Matricule et total de la journée.",
      "Recherche par employé ou matricule, filtre par date et mise en évidence en rouge des retards et des horaires « Non-marqué ».",
    ],
  },
  {
    version: "1.2.19",
    notes: [
      "Guide web « Consulter le guide » illustré avec les 28 images et captures d'écran extraites du PDF.",
      "Agrandissement des captures en plein écran au clic.",
    ],
  },
  {
    version: "1.2.18",
    notes: [
      "Nouvelle page Aide avec bouton « Télécharger le guide (PDF) » et bouton principal « Consulter le guide ».",
      "Guide web avec sommaire à gauche et navigation directe par section.",
    ],
  },
  {
    version: "1.2.17",
    notes: [
      "Pointages flexibles : 5 paires arrivée/départ affichées à la fois avec bouton « Voir plus (5) ».",
      "Pointages globaux : 10 pointages affichés à la fois, du plus récent au plus ancien, avec bouton « Voir plus (10) ».",
    ],
  },
  {
    version: "1.2.16",
    notes: [
      "Pastille rouge « Nouvelle mise à jour » (et point rouge sur mobile) dans la barre supérieure dès qu'une nouvelle version est disponible.",
      "Icône œil sur les champs de mot de passe pour afficher ou masquer la saisie.",
    ],
  },
  {
    version: "1.2.15",
    notes: [
      "Regroupement fiable des paires d'un enseignant par bloc Date + Matricule dans « Synthèse Enseignant ».",
      "Retrait des colonnes techniques K:N de « Synthèse Enseignant » (10 colonnes A:J).",
    ],
  },
];

/** Compare deux versions « x.y.z » : négatif si a < b, positif si a > b, 0 sinon. */
export function comparerVersionsSemantiques(a: string, b: string): number {
  const segments = (valeur: string) =>
    String(valeur)
      .split("-")[0]
      .split(".")
      .map(partie => Number.parseInt(partie, 10) || 0);
  const sa = segments(a);
  const sb = segments(b);
  const taille = Math.max(sa.length, sb.length);
  for (let i = 0; i < taille; i++) {
    const na = sa[i] ?? 0;
    const nb = sb[i] ?? 0;
    if (na !== nb) return na - nb;
  }
  return 0;
}

/**
 * Regroupe les nouveautés à annoncer avant une mise à jour : toutes les livraisons
 * comprises entre la version installée (exclue) et la version annoncée (incluse).
 * Repli sur les notes de la version cible ou sur les notes locales hors connexion.
 */
export function selectionnerNotesMiseAJour(params: {
  versionInstallee: string;
  versionDistante?: string | null;
  notesDistantes?: string[];
  historique?: LivraisonNotes[];
}): LivraisonNotes[] {
  const { versionInstallee, versionDistante, notesDistantes, historique } = params;

  if (versionDistante) {
    const filtrer = (liste: LivraisonNotes[]) =>
      liste
        .filter(
          item =>
            comparerVersionsSemantiques(item.version, versionInstallee) > 0 &&
            comparerVersionsSemantiques(item.version, versionDistante) <= 0,
        )
        .sort((a, b) => comparerVersionsSemantiques(b.version, a.version));

    if (historique?.length) {
      const depuisServeur = filtrer(historique);
      if (depuisServeur.length) return depuisServeur;
    }

    if (notesDistantes?.length) return [{ version: versionDistante, notes: notesDistantes }];

    const locales = filtrer(NOTES_LIVRAISONS);
    if (locales.length) return locales;

    const connue = NOTES_LIVRAISONS.find(item => item.version === versionDistante);
    if (connue) return [connue];
  }

  /* Hors connexion ou version identique : montrer la version installée/courante
     pour que l'utilisateur voit toujours des informations utiles. */
  return NOTES_LIVRAISONS.slice(0, 1);
}
