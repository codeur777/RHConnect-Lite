/**
 * Licence signée Ed25519 et contrôles anti-triche.
 *
 * La clé publique est épinglée dans le bundle : une licence ne peut être
 * acceptée que si elle a été signée par la clé privée de notre plateforme.
 */

import {
  ecrireMeta,
  journaliser,
  lireMeta,
  query,
  run,
  transaction,
  type EtapeTransaction,
} from "./db";

export const CLE_PUBLIQUE_EPINGLEE =
  "MCowBQYDK2VwAyEACnuDUvgtBvvqUjmwrugtXCWYq+801S0to/xjSSnz0rY=";

const JOURS_MAX_SANS_SHEETS = 14;
const TOLERANCE_HORLOGE_MS = 5 * 60 * 1000;

export interface ChargeLicence {
  v: number;
  code: string;
  statut: "actif" | "suspendu" | "expire";
  expire_le: string;
  /** Horodatage serveur de la dernière réactivation ; force le compteur 14 jours. */
  reactivation_le?: string | null;
  server_time: string;
  nonce: string;
}

export interface LicenceLocale extends ChargeLicence {
  charge: string;
  signature: string;
  verifie_le: string;
  date_max_vue: string;
  heure_serveur_sync: string | null;
  compteur_non_sync: number;
  derniere_connexion_sheets?: string | null;
}

export type RaisonBlocage =
  | "aucune_licence"
  | "code_inconnu"
  | "code_suspendu"
  | "code_expire"
  | "signature_invalide"
  | "horloge_reculee"
  | "sheets_obsolete"
  | "licence_invalide";

export interface ResultatLicence {
  ok: boolean;
  raison?: RaisonBlocage;
  licence?: LicenceLocale;
  message: string;
}

function base64urlVersOctets(valeur: string): Uint8Array {
  const normalise = valeur.replace(/-/g, "+").replace(/_/g, "/");
  const binaire = atob(normalise.padEnd(Math.ceil(normalise.length / 4) * 4, "="));
  return Uint8Array.from(binaire, caractere => caractere.charCodeAt(0));
}

async function importerClePublique(cleBase64 = CLE_PUBLIQUE_EPINGLEE) {
  return crypto.subtle.importKey(
    "spki",
    base64urlVersOctets(cleBase64) as BufferSource,
    { name: "Ed25519" },
    false,
    ["verify"],
  );
}

/** Vérifie la signature et retourne la charge utile décodée. */
export async function verifierSignature(
  charge: string,
  signature: string,
  cleBase64 = CLE_PUBLIQUE_EPINGLEE,
): Promise<ChargeLicence> {
  const cle = await importerClePublique(cleBase64);
  const valide = await crypto.subtle.verify(
    "Ed25519",
    cle,
    base64urlVersOctets(signature) as BufferSource,
    base64urlVersOctets(charge) as BufferSource,
  );
  if (!valide) throw new Error("Signature de licence invalide.");

  let donnees: ChargeLicence;
  try {
    donnees = JSON.parse(new TextDecoder().decode(base64urlVersOctets(charge))) as ChargeLicence;
  } catch {
    throw new Error("Charge utile de licence illisible.");
  }

  if (
    donnees.v !== 1 ||
    typeof donnees.code !== "string" ||
    typeof donnees.statut !== "string" ||
    typeof donnees.expire_le !== "string" ||
    typeof donnees.server_time !== "string" ||
    typeof donnees.nonce !== "string" ||
    (donnees.reactivation_le !== undefined &&
      donnees.reactivation_le !== null &&
      typeof donnees.reactivation_le !== "string")
  ) {
    throw new Error("Charge utile de licence incomplète.");
  }

  return donnees;
}

function echec(raison: RaisonBlocage, message: string): ResultatLicence {
  return { ok: false, raison, message };
}

function dateMax(dateA: string, dateB: string): string {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return new Date(Math.max(Number.isFinite(a) ? a : 0, Number.isFinite(b) ? b : 0)).toISOString();
}

/** Instruction SQLite insérant une licence, réutilisable dans une transaction plus large. */
export function etapeLicence(licence: LicenceLocale): EtapeTransaction {
  return {
    sql: `INSERT INTO licence
            (code_client, statut, expire_le, charge, signature, verifie_le,
             date_max_vue, heure_serveur_sync, compteur_non_sync, derniere_connexion_sheets)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(code_client) DO UPDATE SET
            statut = excluded.statut,
            expire_le = excluded.expire_le,
            charge = excluded.charge,
            signature = excluded.signature,
            verifie_le = excluded.verifie_le,
            date_max_vue = excluded.date_max_vue,
            derniere_connexion_sheets = excluded.derniere_connexion_sheets`,
    bind: [
      licence.code,
      licence.statut,
      licence.expire_le,
      licence.charge,
      licence.signature,
      licence.verifie_le,
      licence.date_max_vue,
      licence.heure_serveur_sync,
      licence.compteur_non_sync,
      licence.derniere_connexion_sheets ?? null,
    ],
  };
}

/** Instruction SQLite mettant à jour une clé de meta. */
export function etapeMeta(cle: string, valeur: string): EtapeTransaction {
  return {
    sql: "INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur",
    bind: [cle, valeur],
  };
}

/** Convertit une ligne SQLite en licence locale. */
function normaliser(ligne: Record<string, unknown>): LicenceLocale {
  return {
    v: 1,
    code: String(ligne.code_client),
    statut: String(ligne.statut) as ChargeLicence["statut"],
    expire_le: String(ligne.expire_le),
    server_time: String(ligne.date_max_vue),
    nonce: "",
    charge: String(ligne.charge),
    signature: String(ligne.signature),
    verifie_le: String(ligne.verifie_le),
    date_max_vue: String(ligne.date_max_vue),
    heure_serveur_sync: ligne.heure_serveur_sync ? String(ligne.heure_serveur_sync) : null,
    compteur_non_sync: Number(ligne.compteur_non_sync) || 0,
    derniere_connexion_sheets: ligne.derniere_connexion_sheets
      ? String(ligne.derniere_connexion_sheets)
      : null,
  };
}

/** Contrôle la licence locale, sans réseau. */
export async function chargerLicenceLocale(): Promise<ResultatLicence> {
  const lignes = await query<Record<string, unknown>>("SELECT * FROM licence LIMIT 1");
  if (!lignes.length) return echec("aucune_licence", "Aucune licence enregistrée sur ce poste.");

  const licence = normaliser(lignes[0]);

  try {
    const donnees = await verifierSignature(licence.charge, licence.signature);
    if (donnees.code !== licence.code) return echec("signature_invalide", "Code de licence incohérent.");
  } catch {
    return echec("signature_invalide", "La signature de la licence est invalide.");
  }

  if (licence.statut === "suspendu") return echec("code_suspendu", "Ce code client est suspendu.");
  if (new Date(licence.expire_le).getTime() <= Date.now()) {
    return echec("code_expire", "La licence de ce poste est expirée.");
  }
  if (new Date(licence.date_max_vue).getTime() - Date.now() > TOLERANCE_HORLOGE_MS) {
    return echec("horloge_reculee", "L'horloge du poste a été reculée.");
  }

  return { ok: true, licence, message: "Licence valide." };
}

/**
 * Valide un code auprès de la plateforme, vérifie la signature et met à jour
 * le cache local. Aucune écriture si `persister` est faux (wizard étape 1).
 */
export async function verifierCode(
  code: string,
  { persister = true }: { persister?: boolean } = {},
): Promise<ResultatLicence> {
  const codeNormalise = code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(codeNormalise)) {
    return echec("code_inconnu", "Format de code client invalide.");
  }

  let reponse: Response;
  try {
    reponse = await fetch(`/api/licence?code=${encodeURIComponent(codeNormalise)}`, {
      cache: "no-store",
    });
  } catch {
    const locale = await chargerLicenceLocale();
    if (locale.ok && locale.licence?.code === codeNormalise) {
      return locale;
    }
    return echec("code_inconnu", "Plateforme injoignable et aucun cache valide pour ce code.");
  }

  if (!reponse.ok) {
    const corps = (await reponse.json().catch(() => ({}))) as { erreur?: string };
    if (reponse.status === 404) return echec("code_inconnu", "Ce code client n'existe pas.");
    if (corps.erreur === "suspendu") return echec("code_suspendu", "Ce code client est suspendu.");
    if (corps.erreur === "expire") return echec("code_expire", "Ce code client est expiré.");
    if (corps.erreur === "sheets_obsolete") {
      return echec("sheets_obsolete", "Poste inactif depuis plus de 14 jours : réactivation requise.");
    }
    if (corps.erreur === "trop_de_tentatives") {
      return echec("licence_invalide", "Trop de tentatives. Réessayez dans une minute.");
    }
    return echec("licence_invalide", "La plateforme a refusé ce code.");
  }

  const donnees = (await reponse.json()) as { charge: string; signature: string; format?: string };
  let charge: ChargeLicence;
  try {
    charge = await verifierSignature(donnees.charge, donnees.signature);
  } catch (erreur) {
    // Aucune écriture locale quand le wizard utilise la validation en mémoire.
    if (persister) {
      await journaliser("licence_signature_invalide", codeNormalise, String(erreur));
    }
    return echec("signature_invalide", "La signature de la licence est invalide.");
  }

  if (charge.statut !== "actif") {
    return echec("code_suspendu", "La licence transmise n'est pas active.");
  }
  if (new Date(charge.expire_le).getTime() <= Date.now()) {
    return echec("code_expire", "La licence transmise est expirée.");
  }
  if (new Date(charge.server_time).getTime() - Date.now() > TOLERANCE_HORLOGE_MS) {
    return echec("horloge_reculee", "L'horloge du poste est en retard par rapport au serveur.");
  }

  const ligneExistante = await query<Record<string, unknown>>(
    "SELECT date_max_vue, heure_serveur_sync, compteur_non_sync, derniere_connexion_sheets FROM licence WHERE code_client = ?",
    [charge.code],
  );
  const dateMaxVue = dateMax(
    charge.server_time,
    String(ligneExistante[0]?.date_max_vue || new Date(0).toISOString()),
  );
  const verifieLe = new Date().toISOString();
  const reactivationSignee = charge.reactivation_le || null;
  const reactivationStockee = await lireMeta("reactivation_licence");
  const doitReactiver =
    persister && Boolean(reactivationSignee) && reactivationSignee !== reactivationStockee;
  const derniereConnexion = doitReactiver
    ? verifieLe
    : ligneExistante[0]?.derniere_connexion_sheets
      ? String(ligneExistante[0].derniere_connexion_sheets)
      : null;

  const licence: LicenceLocale = {
    ...charge,
    charge: donnees.charge,
    signature: donnees.signature,
    verifie_le: verifieLe,
    date_max_vue: dateMaxVue,
    heure_serveur_sync: ligneExistante[0]?.heure_serveur_sync
      ? String(ligneExistante[0].heure_serveur_sync)
      : null,
    compteur_non_sync: Number(ligneExistante[0]?.compteur_non_sync) || 0,
    derniere_connexion_sheets: derniereConnexion,
  };

  if (persister) {
    const etapes = [
      etapeLicence(licence),
      etapeMeta("derniere_verification_licence", verifieLe),
    ];
    if (doitReactiver && reactivationSignee) {
      etapes.push(etapeMeta("derniere_connexion_sheets", verifieLe));
      etapes.push(etapeMeta("reactivation_licence", reactivationSignee));
    }
    await transaction(etapes);
    await journaliser(
      "licence_validee",
      licence.code,
      `expire_le=${licence.expire_le}${doitReactiver ? " · reactivation" : ""}`,
    );
  }

  return { ok: true, licence, message: "Licence valide et signée." };
}

/** Enregistre une synchronisation Sheets réussie (contrôle des 14 jours). */
export async function marquerConnexionSheets(heureServeur?: string): Promise<void> {
  const maintenant = new Date().toISOString();
  await ecrireMeta("derniere_connexion_sheets", maintenant);
  await run(
    "UPDATE licence SET derniere_connexion_sheets = ?, heure_serveur_sync = ?",
    [maintenant, heureServeur || maintenant],
  );
  await journaliser("sheets_connexion", "", maintenant);
}

export interface EtatAntiTriche {
  ok: boolean;
  raison?: RaisonBlocage;
  message: string;
  date_max_vue: string;
  heure_serveur_sync: string | null;
  compteur_non_sync: number;
  nonce: string;
}

/** Contrôles appliqués avant chaque pointage (horloge, signature, file locale). */
export async function verifierAntiTriche(): Promise<EtatAntiTriche> {
  const licence = await chargerLicenceLocale();
  const base = {
    date_max_vue: "",
    heure_serveur_sync: null as string | null,
    compteur_non_sync: 0,
    nonce: "",
  };
  if (!licence.ok || !licence.licence) {
    return {
      ok: false,
      raison: licence.raison,
      message: licence.message,
      ...base,
    };
  }

  const locale = licence.licence;
  let nonce = "";
  try {
    nonce = (await verifierSignature(locale.charge, locale.signature)).nonce;
  } catch {
    return {
      ok: false,
      raison: "signature_invalide",
      message: "La signature de la licence est invalide.",
      ...base,
    };
  }

  const heures = [locale.date_max_vue, locale.heure_serveur_sync]
    .filter((valeur): valeur is string => Boolean(valeur))
    .map(valeur => new Date(valeur).getTime())
    .filter(valeur => Number.isFinite(valeur));
  const heureConnueMax = heures.length ? Math.max(...heures) : 0;

  const etat: EtatAntiTriche = {
    ok: true,
    message: "Pointage autorisé.",
    date_max_vue: locale.date_max_vue,
    heure_serveur_sync: locale.heure_serveur_sync,
    compteur_non_sync: locale.compteur_non_sync,
    nonce,
  };

  if (heureConnueMax - Date.now() > TOLERANCE_HORLOGE_MS) {
    return {
      ...etat,
      ok: false,
      raison: "horloge_reculee",
      message: "L'horloge du poste est en retard par rapport aux heures serveur connues.",
    };
  }
  if (locale.compteur_non_sync >= 50) {
    return {
      ...etat,
      ok: false,
      raison: "licence_invalide",
      message: "Trop de pointages non synchronisés (50). Synchronisez le poste avant de continuer.",
    };
  }
  return etat;
}

/** Blocage global : licence et délai maximum sans Google Sheets. */
export async function estBloque(): Promise<{ bloque: boolean; raison?: RaisonBlocage; message: string }> {
  const licence = await chargerLicenceLocale();
  if (!licence.ok) {
    return { bloque: true, raison: licence.raison, message: licence.message };
  }

  const configure = await query<{ n: number }>("SELECT COUNT(*) AS n FROM configuration");
  if (Number(configure[0]?.n) > 0) {
    const derniere = await lireMeta("derniere_connexion_sheets");
    if (!derniere) {
      return {
        bloque: true,
        raison: "sheets_obsolete",
        message: "Aucune connexion au Google Sheet n'a jamais été enregistrée.",
      };
    }
    const delai = Date.now() - new Date(derniere).getTime();
    if (delai > JOURS_MAX_SANS_SHEETS * 86_400_000) {
      return {
        bloque: true,
        raison: "sheets_obsolete",
        message: "Plus de 14 jours sans connexion au Google Sheet. Application bloquée.",
      };
    }
  }

  return { bloque: false, message: "Application autorisée." };
}
