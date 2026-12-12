/**
 * Synchronisation de la file locale vers le proxy Google Sheets.
 *
 * - lot limité, retry avec backoff, déduplication par ID côté serveur ;
 * - aucune écriture locale si le serveur n'a pas confirmé l'écriture Sheets ;
 * - chaque réussite rafraîchit `derniere_connexion_sheets` et l'horloge connue.
 */

import { query, transaction, type EtapeTransaction } from "./db";
import { etapesConnexion, lireEtatPoste } from "./etatPoste";
import { enTetesInstallation } from "./installation";
import { statutMetier, type MethodePointage, type TypePointage } from "./pointages";

export interface LigneFile {
  id: string;
  detected_at: string;
  type: TypePointage;
  methode: MethodePointage;
  identite: string;
  statut_sync: string;
  statut_validation: "aucun" | "a_valider" | "valide" | "rejete";
  date_max_vue: string;
  tentatives: number;
  dernier_erreur: string;
  prochaine_tentative: string | null;
  matricule: string | null;
  prenom: string;
  nom: string;
  poste_libelle: string | null;
  poste_mode: "standard" | "flexible";
  heure_arrivee: string | null;
}

export interface ResultatSync {
  ok: boolean;
  message: string;
  envoyes: number;
  deja_synchronises: number;
  heure_serveur?: string;
  mode?: string;
}

interface ReponseServeur {
  ok?: boolean;
  erreur?: string;
  detail?: string;
  synchronises?: { id: string; sheet_ligne_id?: number | null }[];
  deja_synchronises?: string[];
  en_attente?: string[];
  heure_serveur?: string;
  mode?: string;
  synthese?: { ok: boolean; lignes?: number; en_retard?: number; message?: string } | null;
}

interface ReponseDecision {
  ok?: boolean;
  erreur?: string;
  detail?: string;
  mode?: string;
  ligne?: number | null;
}

/** Décision Admin en attente d'envoi au Google Sheet. */
interface LigneValidationFile {
  pointage_id: string;
  action: "valider" | "rejeter";
  payload: string;
  pointage_sync: number;
  tentatives: number;
  prochaine_tentative: string | null;
  pointage_statut: string | null;
}

interface ResultatValidations {
  envoyees: number;
  restantes: number;
  echecs: number;
  message: string;
}

let synchronisationEnCours: Promise<ResultatSync> | null = null;
const MESSAGE_MODE_TEST =
  "Mode test local actif : aucune ligne n'est écrite dans Google Sheets. " +
  "Installez la clé du compte de service et désactivez RHCL_SHEETS_TEST.";

function backoff(tentatives: number): string {
  const secondes = Math.min(3600, 2 ** Math.min(tentatives + 1, 12));
  return new Date(Date.now() + secondes * 1000).toISOString();
}

function deuxChiffres(valeur: number): string {
  return String(valeur).padStart(2, "0");
}

function dateLocale(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}`;
}

function heureLocale(iso: string): string {
  const date = new Date(iso);
  return `${deuxChiffres(date.getHours())}:${deuxChiffres(date.getMinutes())}`;
}

function minutesHoraire(valeur: string): number {
  const [heures, minutes] = valeur.split(":").map(Number);
  if (!Number.isFinite(heures) || !Number.isFinite(minutes)) return 7 * 60 + 30;
  return heures * 60 + minutes;
}

/** Retard réel d'une arrivée, calculé avec l'horaire du poste (07:30 par défaut). */
export function retardArrivee(pointage: LigneFile): number {
  if (pointage.type !== "arrivee") return 0;
  /* Un poste flexible n'a pas d'horaire fixe : aucune arrivée n'est en retard. */
  if (pointage.poste_mode === "flexible") return 0;
  const date = new Date(pointage.detected_at);
  const constate = date.getHours() * 60 + date.getMinutes();
  return Math.max(0, constate - minutesHoraire(pointage.heure_arrivee || "07:30"));
}

/** Lit la file, en respectant le délai de backoff de chaque ligne. */
export async function lireFileAttente(limite = 50): Promise<LigneFile[]> {
  return query<LigneFile>(
    `SELECT pt.id, pt.detected_at, pt.type, pt.methode, pt.identite, pt.statut_sync,
            pt.statut_validation, pt.date_max_vue,
            sq.tentatives, sq.dernier_erreur, sq.prochaine_tentative,
            u.matricule, u.prenom, u.nom, p.libelle AS poste_libelle,
            COALESCE(p.mode, 'standard') AS poste_mode, p.heure_arrivee
       FROM sync_queue sq
       JOIN pointages pt ON pt.id = sq.pointage_id
       JOIN utilisateurs u ON u.id = pt.utilisateur_id
       LEFT JOIN postes p ON p.id = u.poste_id
      WHERE sq.synced_at IS NULL
        AND (sq.prochaine_tentative IS NULL OR sq.prochaine_tentative <= ?)
      ORDER BY pt.detected_at ASC
      LIMIT ?`,
    [new Date().toISOString(), limite],
  );
}

/** Nombre de décisions Admin appliquées localement et pas encore dans le Sheet. */
export async function compterValidationsEnAttente(): Promise<number> {
  const lignes = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM validation_queue WHERE envoye_le IS NULL",
  );
  return Number(lignes[0]?.n) || 0;
}

/** Décisions dues, avec l'état local du pointage (absent après un rejet). */
async function lireValidationsEnAttente(limite = 20): Promise<LigneValidationFile[]> {
  return query<LigneValidationFile>(
    `SELECT vq.pointage_id, vq.action, vq.payload, vq.pointage_sync,
            vq.tentatives, vq.prochaine_tentative, pt.statut_sync AS pointage_statut
       FROM validation_queue vq
       LEFT JOIN pointages pt ON pt.id = vq.pointage_id
      WHERE vq.envoye_le IS NULL
        AND (vq.prochaine_tentative IS NULL OR vq.prochaine_tentative <= ?)
      ORDER BY vq.cree_le ASC
      LIMIT ?`,
    [new Date().toISOString(), limite],
  );
}

function etapesConfirmation(
  ligne: LigneValidationFile,
  detail: string,
  maintenant: string,
): EtapeTransaction[] {
  return [
    {
      sql: `UPDATE validation_queue
               SET envoye_le = ?, dernier_erreur = '', prochaine_tentative = NULL
             WHERE pointage_id = ? AND envoye_le IS NULL`,
      bind: [maintenant, ligne.pointage_id],
    },
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            VALUES (?, 'validation_sync_ok', ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        ligne.pointage_id,
        `${ligne.action} · ${detail}`,
        maintenant,
      ],
    },
  ];
}

function etapesEchec(
  ligne: LigneValidationFile,
  detail: string,
  maintenant: string,
): EtapeTransaction[] {
  return [
    {
      sql: `UPDATE validation_queue
               SET tentatives = tentatives + 1, dernier_erreur = ?, prochaine_tentative = ?
             WHERE pointage_id = ? AND envoye_le IS NULL`,
      bind: [detail.slice(0, 500), backoff(ligne.tentatives), ligne.pointage_id],
    },
    {
      sql: `INSERT INTO journal (id, action, cible, detail, date)
            VALUES (?, 'validation_sync_echec', ?, ?, ?)`,
      bind: [
        globalThis.crypto.randomUUID(),
        ligne.pointage_id,
        `${ligne.action} · ${detail.slice(0, 300)}`,
        maintenant,
      ],
    },
  ];
}

/**
 * Rejoue les décisions Admin en attente. Appelée uniquement après une preuve de
 * connexion au proxy Sheets (ping ou écriture de pointages réussie).
 *
 * Une validation décidée avant l'écriture du pointage part avec lui grâce à son
 * statut local ; elle est tout de même renvoyée si la ligne a pu être écrite en
 * orange entre-temps, pour garantir la normalisation et l'ajout à la Synthèse.
 */
async function rejouerValidations(): Promise<ResultatValidations> {
  const maintenant = new Date().toISOString();
  const file = await lireValidationsEnAttente();
  const etapes: EtapeTransaction[] = [];
  let envoyees = 0;
  let echecs = 0;
  let dernierEchec = "";

  for (const ligne of file) {
    const dejaSynchronise = Number(ligne.pointage_sync) === 1;

    if (!dejaSynchronise && ligne.action === "valider") {
      /* Pointage encore en file : il partira avec le statut « valide ». */
      if (ligne.pointage_statut && ligne.pointage_statut !== "sync") continue;
      if (!ligne.pointage_statut) {
        etapes.push(...etapesConfirmation(ligne, "pointage local introuvable", maintenant));
        envoyees += 1;
        continue;
      }
    }

    let charge: unknown;
    try {
      charge = JSON.parse(ligne.payload);
    } catch {
      etapes.push(...etapesConfirmation(ligne, "charge utile illisible", maintenant));
      continue;
    }

    let reponse: Response;
    try {
      reponse = await fetch("/api/pointages/valider", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await enTetesInstallation()) },
        body: JSON.stringify({ action: ligne.action, pointage: charge }),
      });
    } catch (erreur) {
      dernierEchec = `réseau indisponible : ${erreur instanceof Error ? erreur.message : String(erreur)}`;
      etapes.push(...etapesEchec(ligne, dernierEchec, maintenant));
      echecs += 1;
      break;
    }

    const corps = (await reponse.json().catch(() => ({}))) as ReponseDecision;
    if (reponse.ok && corps.ok) {
      etapes.push(...etapesConfirmation(ligne, `ligne=${corps.ligne ?? "introuvable"}`, maintenant));
      envoyees += 1;
      continue;
    }

    const detail = corps.detail || corps.erreur || `HTTP ${reponse.status}`;
    /* Rejet : un 409 signifie que le serveur ne connaît plus ce pointage
       (jamais écrit, ou rejet déjà appliqué dont la réponse s'est perdue).
       Dans les deux cas, il n'y a plus de ligne Sheet à supprimer. */
    if (ligne.action === "rejeter" && reponse.status === 409) {
      etapes.push(...etapesConfirmation(ligne, "aucune ligne Sheet à supprimer", maintenant));
      envoyees += 1;
      continue;
    }

    dernierEchec = detail;
    etapes.push(...etapesEchec(ligne, detail, maintenant));
    echecs += 1;
    if (corps.mode === "test-local") break;
  }

  let erreurLocale = "";
  if (etapes.length) {
    try {
      await transaction(etapes);
    } catch (erreur) {
      erreurLocale = erreur instanceof Error ? erreur.message : String(erreur);
    }
  }

  const restantes = await compterValidationsEnAttente();
  let message = "";
  if (envoyees) message = `${envoyees} décision(s) Admin transmise(s) au Google Sheet.`;
  if (echecs) {
    message += `${message ? " " : ""}Transmission impossible de ${echecs} décision(s) Admin : ${dernierEchec}. Nouvelle tentative automatique.`;
  } else if (!envoyees && restantes) {
    message = `${restantes} décision(s) Admin en attente de la synchronisation du pointage.`;
  }
  if (erreurLocale) {
    message += `${message ? " " : ""}Enregistrement local des décisions impossible : ${erreurLocale}`;
  }
  return { envoyees, restantes, echecs, message };
}

async function executerSync(tailleLot: number, declencheur: string): Promise<ResultatSync> {
  const configurations = await query<{ spreadsheet_id: string; sheet_name: string; site: string }>(
    "SELECT spreadsheet_id, sheet_name, site FROM configuration LIMIT 1",
  );
  const configuration = configurations[0];
  if (!configuration) {
    return { ok: false, message: "Poste non configuré : synchronisation impossible.", envoyes: 0, deja_synchronises: 0 };
  }
  const site = String(configuration.site || "").trim();

  const file = await lireFileAttente(tailleLot);
  const maintenant = new Date().toISOString();

  /* Même sans pointage en attente, on prouve la connexion au proxy Sheets. */
  if (!file.length) {
    try {
      const reponse = await fetch("/api/sheets/connexion", {
        cache: "no-store",
        headers: await enTetesInstallation(),
      });
      const corps = (await reponse.json().catch(() => ({}))) as ReponseServeur;
      if (!reponse.ok) throw new Error(corps.erreur || "connexion_refusee");
      if (corps.mode === "test-local") {
        return { ok: false, message: MESSAGE_MODE_TEST, envoyes: 0, deja_synchronises: 0 };
      }
      const heureServeur = corps.heure_serveur || maintenant;
      await transaction([
        ...etapesConnexion(heureServeur, maintenant, 0),
        {
          sql: `INSERT INTO journal (id, action, cible, detail, date)
                VALUES (?, 'sheets_ping', ?, ?, ?)`,
          bind: [
            globalThis.crypto.randomUUID(),
            configuration.spreadsheet_id,
            `declencheur=${declencheur}`,
            maintenant,
          ],
        },
      ]);
      const validations = await rejouerValidations().catch(
        (): ResultatValidations => ({ envoyees: 0, restantes: 0, echecs: 0, message: "" }),
      );
      return {
        ok: true,
        message: `Connexion au Google Sheet confirmée.${
          validations.message ? ` ${validations.message}` : ""
        }`,
        envoyes: 0,
        deja_synchronises: 0,
        heure_serveur: heureServeur,
      };
    } catch (erreur) {
      return {
        ok: false,
        message: `Connexion au Google Sheet impossible : ${erreur instanceof Error ? erreur.message : String(erreur)}`,
        envoyes: 0,
        deja_synchronises: 0,
      };
    }
  }

  let reponse: Response;
  try {
    reponse = await fetch("/api/pointages", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await enTetesInstallation()) },
      body: JSON.stringify({
        pointages: file.map(pointage => ({
          id: pointage.id,
          horodatage: pointage.detected_at,
          type: pointage.type,
          methode: pointage.methode,
          identite: pointage.identite,
          // Le Sheet attend un statut métier, pas l'état de la file locale.
          statut: statutMetier(pointage.type),
          // Un pointage badge reste « à valider » : ligne orange, pas de Synthèse.
          statut_validation: pointage.statut_validation || "aucun",
          date_local: dateLocale(pointage.detected_at),
          heure_locale: heureLocale(pointage.detected_at),
          matricule: String(pointage.matricule || ""),
          employe: `${pointage.prenom || ""} ${pointage.nom || ""}`.trim(),
          poste: String(pointage.poste_libelle || ""),
          site,
          poste_mode: pointage.poste_mode === "flexible" ? "flexible" : "standard",
          retard_minutes: retardArrivee(pointage),
          date_max_vue: pointage.date_max_vue,
        })),
      }),
    });
  } catch (erreur) {
    await marquerEchec(file, `reseau_indisponible: ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    return {
      ok: false,
      message: "Serveur injoignable : pointages conservés en file locale.",
      envoyes: 0,
      deja_synchronises: 0,
    };
  }

  const corps = (await reponse.json().catch(() => ({}))) as ReponseServeur;
  if (!reponse.ok || !corps.ok) {
    if (corps.mode === "test-local") {
      return { ok: false, message: MESSAGE_MODE_TEST, envoyes: 0, deja_synchronises: 0 };
    }
    const detail = corps.detail || corps.erreur || `HTTP ${reponse.status}`;
    await marquerEchec(file, detail);
    return {
      ok: false,
      message: `Synchronisation refusée : ${detail}. Les pointages restent en file locale.`,
      envoyes: 0,
      deja_synchronises: 0,
    };
  }

  const confirmes = new Map<string, number | null>();
  for (const ligne of corps.synchronises || []) confirmes.set(ligne.id, ligne.sheet_ligne_id ?? null);
  for (const id of corps.deja_synchronises || []) if (!confirmes.has(id)) confirmes.set(id, null);

  const heureServeur = corps.heure_serveur || maintenant;
  const etapes: EtapeTransaction[] = [];
  for (const [id, ligne] of confirmes) {
    etapes.push({
      sql: "UPDATE pointages SET statut_sync = 'sync', sheet_ligne_id = ? WHERE id = ?",
      bind: [ligne, id],
    });
    etapes.push({
      sql: `UPDATE sync_queue
               SET synced_at = ?, tentatives = 0, dernier_erreur = '', prochaine_tentative = NULL
             WHERE pointage_id = ?`,
      bind: [maintenant, id],
    });
  }
  etapes.push(...etapesConnexion(heureServeur, maintenant, confirmes.size));
  etapes.push({
    sql: `INSERT INTO journal (id, action, cible, detail, date)
          VALUES (?, 'sheets_sync_ok', ?, ?, ?)`,
    bind: [
      globalThis.crypto.randomUUID(),
      configuration.spreadsheet_id,
      `${confirmes.size} ligne(s) · ${corps.mode || "sheet"} · declencheur=${declencheur}`,
      maintenant,
    ],
  });

  try {
    await transaction(etapes);
  } catch (erreur) {
    return {
      ok: false,
      message: `Écriture Sheets réussie mais validation locale impossible : ${
        erreur instanceof Error ? erreur.message : String(erreur)
      }`,
      envoyes: 0,
      deja_synchronises: 0,
    };
  }

  const validations = await rejouerValidations().catch(
    (): ResultatValidations => ({ envoyees: 0, restantes: 0, echecs: 0, message: "" }),
  );
  const synthese = corps.synthese;
  const detailSynthese = synthese?.ok
    ? ` · Synthèse : ${synthese.lignes ?? 0} ligne(s), ${synthese.en_retard ?? 0} en retard`
    : synthese?.message
      ? ` · Erreur Synthèse : ${synthese.message}`
      : "";

  return {
    ok: true,
    message: `${
      confirmes.size
        ? `${confirmes.size} pointage(s) synchronisé(s) avec succès.`
        : "Aucun nouveau pointage à synchroniser."
    }${detailSynthese}${validations.message ? ` ${validations.message}` : ""}`,
    envoyes: confirmes.size,
    deja_synchronises: (corps.deja_synchronises || []).length,
    heure_serveur: heureServeur,
    mode: corps.mode,
  };
}

async function marquerEchec(file: LigneFile[], erreur: string): Promise<void> {
  const maintenant = new Date().toISOString();
  const etapes: EtapeTransaction[] = file.map(pointage => ({
    sql: `UPDATE sync_queue
             SET tentatives = tentatives + 1, dernier_erreur = ?, prochaine_tentative = ?
           WHERE pointage_id = ?`,
    bind: [erreur.slice(0, 500), backoff(pointage.tentatives), pointage.id],
  }));
  etapes.push({
    sql: `INSERT INTO journal (id, action, cible, detail, date)
          VALUES (?, 'sheets_sync_echec', ?, ?, ?)`,
    bind: [globalThis.crypto.randomUUID(), "", `${file.length} ligne(s) · ${erreur.slice(0, 300)}`, maintenant],
  });
  await transaction(etapes).catch(() => undefined);
}

/**
 * Lance une synchronisation. Les appels concurrents partagent la même promesse.
 */
export function synchroniserMaintenant({
  tailleLot = 50,
  declencheur = "manuel",
}: { tailleLot?: number; declencheur?: string } = {}): Promise<ResultatSync> {
  if (synchronisationEnCours) return synchronisationEnCours;
  synchronisationEnCours = executerSync(tailleLot, declencheur)
    .then(resultat => {
      /* Succès ou échec, la file a pu changer : le bandeau et les écrans
         d'administration se rafraîchissent sans attendre leur minuteur. */
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("rhcl:file-change"));
      }
      return resultat;
    })
    .finally(() => {
      synchronisationEnCours = null;
    });
  return synchronisationEnCours;
}

/**
 * Compte les pointages encore présents dans la file locale, sans tenir compte
 * du délai de backoff : c'est le chiffre affiché au personnel (« 3 pointages
 * en attente »). Requête locale, aucun appel réseau.
 */
export async function etatFileLocale(): Promise<{ en_attente: number; en_erreur: number }> {
  const lignes = await query<{ n: number; e: number }>(
    `SELECT COUNT(*) AS n,
            SUM(CASE WHEN dernier_erreur <> '' THEN 1 ELSE 0 END) AS e
       FROM sync_queue WHERE synced_at IS NULL`,
  );
  return {
    en_attente: Number(lignes[0]?.n) || 0,
    en_erreur: Number(lignes[0]?.e) || 0,
  };
}

/** État affiché dans les paramètres Admin. */
export async function etatSynchronisation(): Promise<{
  en_attente: number;
  en_erreur: number;
  decisions_en_attente: number;
  decisions_en_erreur: number;
  derniere_connexion: string | null;
  compteur_non_sync: number;
}> {
  const [file, etat, decisions] = await Promise.all([
    etatFileLocale(),
    lireEtatPoste(),
    query<{ n: number; e: number }>(
      `SELECT COUNT(*) AS n,
              SUM(CASE WHEN dernier_erreur <> '' THEN 1 ELSE 0 END) AS e
         FROM validation_queue WHERE envoye_le IS NULL`,
    ),
  ]);
  return {
    en_attente: file.en_attente,
    en_erreur: file.en_erreur,
    decisions_en_attente: Number(decisions[0]?.n) || 0,
    decisions_en_erreur: Number(decisions[0]?.e) || 0,
    derniere_connexion: etat.derniere_connexion_sheets,
    compteur_non_sync: etat.compteur_non_sync,
  };
}
