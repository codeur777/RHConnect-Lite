/**
 * Notifications persistantes : uniquement les arrivées réellement enregistrées
 * après l'horaire prévu du poste. Aucune donnée de démonstration.
 */

import { query, run, transaction, type EtapeTransaction } from "./db";
import { HORAIRES_DEFAUT } from "./employes";

interface ArriveeLigne {
  id: string;
  prenom: string;
  nom: string;
  poste_libelle: string | null;
  heure_arrivee: string | null;
  detected_at: string;
}

interface NotificationLigne {
  id: string;
  titre: string;
  detail: string;
  horodatage: string;
  retard_minutes: number;
  lu: number;
  cree_le: string;
}

export interface RetardNotification {
  id: string;
  titre: string;
  detail: string;
  horodatage: string;
  retardMinutes: number;
  lu: boolean;
}

/** Émis à chaque changement pour que le badge de l'en-tête suive la base en direct. */
export const EVENEMENT_NOTIFICATIONS = "rhcl:notifications-modifiees";

function notifierChangement(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(EVENEMENT_NOTIFICATIONS));
  }
}

function minutesHoraire(valeur: string): number {
  const [heures, minutes] = valeur.split(":").map(Number);
  if (!Number.isFinite(heures) || !Number.isFinite(minutes)) return 0;
  return heures * 60 + minutes;
}

function minutesLocales(iso: string): number {
  const date = new Date(iso);
  return date.getHours() * 60 + date.getMinutes();
}

export function formatRetard(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const heures = Math.floor(minutes / 60);
  const reste = minutes % 60;
  return reste ? `${heures} h ${reste}` : `${heures} h`;
}

function construireNotification(arrivee: ArriveeLigne): { titre: string; detail: string; retardMinutes: number } | null {
  const attendu = minutesHoraire(arrivee.heure_arrivee || HORAIRES_DEFAUT.heure_arrivee);
  const constate = minutesLocales(arrivee.detected_at);
  const retardMinutes = constate - attendu;
  if (retardMinutes <= 0) return null;

  const date = new Date(arrivee.detected_at);
  const heure = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const jour = date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  return {
    titre: `${arrivee.prenom} ${arrivee.nom} — retard de ${formatRetard(retardMinutes)}`,
    detail: `${arrivee.poste_libelle || "Sans poste"} · arrivée à ${heure} le ${jour} (prévu ${arrivee.heure_arrivee || HORAIRES_DEFAUT.heure_arrivee})`,
    retardMinutes,
  };
}

/**
 * Inscrit les retards constatés qui ne sont pas encore en base. L'identifiant
 * d'une notification est celui du pointage : l'insertion est idempotente.
 * Les notifications supprimées par l'Admin restent exclues.
 */
export async function actualiserNotificationsRetards(): Promise<number> {
  const [arrivees, exclus] = await Promise.all([
    query<ArriveeLigne>(
      `SELECT pt.id, u.prenom, u.nom, p.libelle AS poste_libelle,
              p.heure_arrivee, pt.detected_at
         FROM pointages pt
         JOIN utilisateurs u ON u.id = pt.utilisateur_id
         LEFT JOIN postes p ON p.id = u.poste_id
        WHERE pt.type = 'arrivee'
          AND COALESCE(p.mode, 'standard') <> 'flexible'
        ORDER BY pt.detected_at DESC`,
    ),
    query<{ id: string }>("SELECT id FROM notifications_exclues"),
  ]);

  const idsExclus = new Set(exclus.map(ligne => ligne.id));
  const cree_le = new Date().toISOString();
  const etapes: EtapeTransaction[] = [];

  for (const arrivee of arrivees) {
    if (idsExclus.has(arrivee.id)) continue;
    const contenu = construireNotification(arrivee);
    if (!contenu) continue;
    etapes.push({
      sql: `INSERT OR IGNORE INTO notifications
              (id, titre, detail, horodatage, retard_minutes, lu, cree_le)
            VALUES (?, ?, ?, ?, ?, 0, ?)`,
      bind: [
        arrivee.id,
        contenu.titre,
        contenu.detail,
        arrivee.detected_at,
        contenu.retardMinutes,
        cree_le,
      ],
    });
  }

  if (!etapes.length) return 0;
  /* Chaque INSERT est idempotent : on ne signale que les lignes réellement ajoutées. */
  let ajoutees = 0;
  for (const etape of etapes) {
    const resultat = await run(etape.sql, etape.bind);
    ajoutees += resultat.changes || 0;
  }
  if (ajoutees) notifierChangement();
  return ajoutees;
}

function convertir(lignes: NotificationLigne[]): RetardNotification[] {
  return lignes.map(ligne => ({
    id: ligne.id,
    titre: ligne.titre,
    detail: ligne.detail,
    horodatage: ligne.horodatage,
    retardMinutes: Number(ligne.retard_minutes) || 0,
    lu: Number(ligne.lu) === 1,
  }));
}

/** Toutes les notifications persistées, non lues en premier puis les plus récentes. */
export async function listerNotifications(): Promise<RetardNotification[]> {
  await actualiserNotificationsRetards();
  const lignes = await query<NotificationLigne>(
    `SELECT id, titre, detail, horodatage, retard_minutes, lu, cree_le
       FROM notifications
      ORDER BY lu ASC, cree_le DESC`,
  );
  return convertir(lignes);
}

/** Les N dernières notifications par date, pour le menu de l'en-tête. */
export async function listerDernieresNotifications(limite = 3): Promise<RetardNotification[]> {
  await actualiserNotificationsRetards();
  const lignes = await query<NotificationLigne>(
    `SELECT id, titre, detail, horodatage, retard_minutes, lu, cree_le
       FROM notifications
      ORDER BY horodatage DESC, cree_le DESC
      LIMIT ?`,
    [limite],
  );
  return convertir(lignes);
}

/** Nombre exact de notifications non lues : seule source du badge de l'en-tête. */
export async function compterNotificationsNonLues(): Promise<number> {
  await actualiserNotificationsRetards();
  const lignes = await query<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE lu = 0");
  return Number(lignes[0]?.n) || 0;
}

/** Conservé pour la cloche : les retards sont désormais persistés. */
export const listerRetards = listerNotifications;

export async function marquerNotificationLue(id: string): Promise<void> {
  const resultat = await run("UPDATE notifications SET lu = 1 WHERE id = ? AND lu = 0", [id]);
  if (resultat.changes) notifierChangement();
}

export async function marquerToutesLues(): Promise<number> {
  const resultat = await run("UPDATE notifications SET lu = 1 WHERE lu = 0");
  if (resultat.changes) notifierChangement();
  return resultat.changes || 0;
}

export async function supprimerNotification(id: string): Promise<void> {
  await transaction([
    { sql: "INSERT OR IGNORE INTO notifications_exclues (id) VALUES (?)", bind: [id] },
    { sql: "DELETE FROM notifications WHERE id = ?", bind: [id] },
  ]);
  notifierChangement();
}

export async function viderNotifications(): Promise<void> {
  await transaction([
    { sql: "INSERT OR IGNORE INTO notifications_exclues (id) SELECT id FROM notifications" },
    { sql: "DELETE FROM notifications" },
  ]);
  notifierChangement();
}
