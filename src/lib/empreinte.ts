/**
 * Pont local vers l'agent Windows `RHConnectAgent`. Les templates ne quittent
 * jamais le poste : ils sont envoyés uniquement à `127.0.0.1`, via une requête
 * authentifiée par jeton et dont l'Origin est vérifiée côté agent.
 */

const CLE_URL = "rhcl_agent_url";
const CLE_JETON = "rhcl_agent_token";
const URL_DEFAUT = "http://127.0.0.1:37841";

export interface ConfigurationAgent {
  url: string;
  token: string;
}

export interface EtatAgent {
  ok: boolean;
  lecteur_id: string;
  mode: "sdk" | "simulation";
  message: string;
}

export function lireConfigurationAgent(): ConfigurationAgent {
  return {
    url: localStorage.getItem(CLE_URL) || URL_DEFAUT,
    token: localStorage.getItem(CLE_JETON) || "",
  };
}

export function enregistrerConfigurationAgent(url: string, token: string): void {
  const propre = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/i.test(propre)) {
    throw new Error("L'agent doit écouter sur 127.0.0.1 ou localhost.");
  }
  if (!token.trim()) throw new Error("Le jeton de l'agent est obligatoire.");
  localStorage.setItem(CLE_URL, propre);
  localStorage.setItem(CLE_JETON, token.trim());
}

async function appelerAgent<T>(chemin: string, corps: Record<string, unknown>): Promise<T> {
  const configuration = lireConfigurationAgent();
  if (!configuration.token) throw new Error("Agent non configuré (jeton manquant).");

  let reponse: Response;
  try {
    reponse = await fetch(new URL(chemin, configuration.url), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-RHCL-Token": configuration.token,
      },
      body: JSON.stringify(corps),
      cache: "no-store",
    });
  } catch {
    throw new Error("Agent local injoignable. Vérifiez qu'il est démarré.");
  }

  const donnees = (await reponse.json().catch(() => ({}))) as T & { erreur?: string };
  if (!reponse.ok) throw new Error(donnees.erreur || `Agent : réponse ${reponse.status}.`);
  return donnees;
}

function refusSimulation(mode: EtatAgent["mode"]): string | null {
  if (import.meta.env.PROD && mode === "simulation") {
    return "Agent en mode simulation : opération refusée en production. Configurez le lecteur d'empreinte réel.";
  }
  return null;
}

/** Health-check de l'agent (le jeton est envoyé pour les agents qui l'exigent). */
export async function testerAgent(): Promise<EtatAgent> {
  const configuration = lireConfigurationAgent();
  try {
    const reponse = await fetch(new URL("/health", configuration.url), {
      cache: "no-store",
      headers: { "X-RHCL-Token": configuration.token },
    });
    const donnees = (await reponse.json()) as {
      ok?: boolean;
      lecteur_id?: string;
      mode?: "sdk" | "simulation";
      erreur?: string;
    };
    if (!reponse.ok || !donnees.ok) {
      return { ok: false, lecteur_id: "", mode: "sdk", message: donnees.erreur || "Agent indisponible." };
    }
    return {
      ok: true,
      lecteur_id: String(donnees.lecteur_id || ""),
      mode: donnees.mode === "simulation" ? "simulation" : "sdk",
      message: donnees.mode === "simulation" ? "Agent en simulation (développement uniquement)." : "Agent prêt.",
    };
  } catch {
    return { ok: false, lecteur_id: "", mode: "sdk", message: "Agent local injoignable." };
  }
}

/** Enrôlement : trois captures du même doigt, comparées par l'agent. */
export async function capturerTemplatesEnrolement(): Promise<{
  lecteur_id: string;
  templates: string[];
}> {
  const sante = await testerAgent();
  if (!sante.ok) throw new Error(sante.message);
  const refus = refusSimulation(sante.mode);
  if (refus) throw new Error(refus);
  const reponse = await appelerAgent<{
    ok?: boolean;
    lecteur_id?: string;
    templates?: string[];
    erreur?: string;
  }>("/enroll", { poses: 3 });
  if (!reponse.ok || !Array.isArray(reponse.templates) || reponse.templates.length !== 3) {
    throw new Error(reponse.erreur || "L'agent n'a pas renvoyé trois templates.");
  }
  return { lecteur_id: String(reponse.lecteur_id), templates: reponse.templates };
}

/**
 * Vérification 1:1 : la comparaison est faite par l'agent, côté poste. Un
 * lecteur différent impose un ré-enrôlement (les templates d'un capteur ne sont
 * pas interchangeables).
 */
export async function verifierEmpreinte(options: {
  templates: string[];
  lecteur_id_enrole: string;
}): Promise<{ ok: boolean; message: string; score: number }> {
  const sante = await testerAgent();
  if (!sante.ok) return { ok: false, message: sante.message, score: 0 };
  const refus = refusSimulation(sante.mode);
  if (refus) return { ok: false, message: refus, score: 0 };
  if (!options.lecteur_id_enrole || options.lecteur_id_enrole !== sante.lecteur_id) {
    return {
      ok: false,
      message: "Lecteur changé : ré-enrôlement obligatoire.",
      score: 0,
    };
  }

  const reponse = await appelerAgent<{
    ok?: boolean;
    score?: number;
    erreur?: string;
  }>("/verify", { templates: options.templates });
  if (!reponse.ok) return { ok: false, message: reponse.erreur || "Empreinte non reconnue.", score: 0 };
  return { ok: true, message: "Empreinte reconnue.", score: Number(reponse.score) || 1 };
}

/**
 * Identification 1:N : une seule pose du doigt est comparée par l'agent à
 * chaque employé enrôlé sur ce lecteur. Aucun badge n'est nécessaire.
 */
export async function identifierEmpreinte(
  candidats: Array<{ utilisateurId: string; templates: string[] }>,
): Promise<{ ok: boolean; utilisateurId?: string; message: string }> {
  if (!candidats.length) return { ok: false, message: "Aucune empreinte enregistrée sur ce lecteur." };
  const reponse = await appelerAgent<{
    ok?: boolean;
    utilisateur_id?: string;
    score?: number;
    erreur?: string;
  }>("/identifier", {
    candidats: candidats.map(candidat => ({
      id: candidat.utilisateurId,
      templates: candidat.templates,
    })),
  });
  if (!reponse.ok) {
    return { ok: false, message: reponse.erreur || "Aucune empreinte enregistrée ne correspond." };
  }
  return {
    ok: true,
    utilisateurId: reponse.utilisateur_id,
    message: `Empreinte reconnue (score ${Number(reponse.score || 0).toFixed(2)}).`,
  };
}
