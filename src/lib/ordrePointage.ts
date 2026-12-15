/**
 * Règles d'ordre des pointages d'une journée.
 *
 * Poste standard : arrivée → [pause → reprise] → départ.
 * - le départ est autorisé sans avoir enregistré de pause/reprise ;
 * - une pause doit toujours être suivie d'une reprise avant le départ ;
 * - aucune reprise sans pause ;
 * - aucun pointage n'est possible après le départ.
 *
 * Poste flexible : alternance arrivée → départ, autant de fois que nécessaire.
 *
 * Ce module est volontairement pur (aucun import) pour rester facilement
 * testable et réutilisable côté interface.
 */

export type TypePointageJour = "arrivee" | "pause" | "reprise" | "depart";

/**
 * Vérifie qu'un pointage respecte la séquence de la journée.
 * @param modeFlexible poste flexible (arrivée/départ uniquement)
 * @param typesJour types déjà enregistrés aujourd'hui, dans l'ordre chronologique
 * @param type pointage demandé
 * @returns un message d'erreur si l'ordre est violé, sinon `null`
 */
export function verifierOrdrePointage(
  modeFlexible: boolean,
  typesJour: readonly string[],
  type: TypePointageJour,
): string | null {
  const dernier = typesJour[typesJour.length - 1];
  const aArrivee = typesJour.includes("arrivee");
  const aDepart = typesJour.includes("depart");

  if (modeFlexible) {
    if (type === "arrivee") {
      return dernier === "arrivee"
        ? "Vous êtes déjà enregistré comme présent : enregistrez d'abord votre départ."
        : null;
    }
    if (type === "depart") {
      return dernier === "arrivee"
        ? null
        : "Enregistrez d'abord votre arrivée avant de pouvoir marquer votre départ.";
    }
    return "Ce poste flexible n'accepte que les arrivées et les départs.";
  }

  if (type === "arrivee") {
    return aArrivee ? "Vous avez déjà enregistré votre arrivée aujourd'hui." : null;
  }

  if (!aArrivee) {
    return "Enregistrez d'abord votre arrivée avant de pouvoir enregistrer une pause, une reprise ou un départ.";
  }

  /* Le départ clôt la journée : plus aucun pointage n'est accepté ensuite. */
  if (aDepart) {
    return "Votre départ est déjà enregistré : aucun autre pointage n'est possible aujourd'hui.";
  }

  switch (type) {
    case "pause":
      if (dernier === "pause") {
        return "Vous êtes déjà en pause : enregistrez votre reprise avant une nouvelle pause.";
      }
      return dernier === "arrivee" || dernier === "reprise"
        ? null
        : "La pause n'est possible qu'après une arrivée ou une reprise.";
    case "reprise":
      return dernier === "pause" ? null : "La reprise n'est possible qu'après une pause.";
    case "depart":
      if (dernier === "pause") {
        return "Enregistrez d'abord votre reprise après la pause avant de marquer votre départ.";
      }
      return dernier === "arrivee" || dernier === "reprise"
        ? null
        : "Enregistrez d'abord votre arrivée avant de pouvoir marquer votre départ.";
    default:
      return "Pointage invalide.";
  }
}
