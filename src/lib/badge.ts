/** Lecture et vérification locale des badges QR `RHCL:<code>:<jeton>`. */

import { empreinteSha256 } from "./crypto";
import { query } from "./db";

export interface BadgeAnalyse {
  code: string;
  jeton: string;
}

export interface EmployeBadge {
  id: string;
  nom: string;
  prenom: string;
  matricule: string | null;
  email: string;
  poste_libelle: string | null;
  statut_biometrie: "non_enrole" | "enrole";
  payload_qr: string;
}

/** Analyse syntaxique stricte : aucun jeton arbitraire n'est accepté. */
export function analyserChargeQr(charge: string): BadgeAnalyse | null {
  const correspondance = charge
    .trim()
    .match(/^RHCL:([A-Z0-9][A-Z0-9-]{3,63}):([A-Za-z0-9_-]{20,100})$/);
  if (!correspondance) return null;
  return { code: correspondance[1], jeton: correspondance[2] };
}

/**
 * Vérifie le jeton par son empreinte SHA-256 stockée, pas par la charge QR :
 * une charge modifiée ne peut donc pas être acceptée.
 */
export async function verifierBadge(
  charge: string,
): Promise<{ ok: boolean; employe?: EmployeBadge; message: string }> {
  const analyse = analyserChargeQr(charge);
  if (!analyse) return { ok: false, message: "Format de badge invalide (attendu : RHCL:code:jeton)." };

  const licences = await query<{ code_client: string }>("SELECT code_client FROM licence LIMIT 1");
  const codeClient = licences[0]?.code_client;
  if (!codeClient) return { ok: false, message: "Aucune licence valide sur ce poste." };
  if (analyse.code !== codeClient) {
    return { ok: false, message: "Ce badge n'appartient pas à ce client." };
  }

  const jetonHash = await empreinteSha256(analyse.jeton);
  const lignes = await query<EmployeBadge & { badge_actif: number; employe_actif: number; role: string }>(`
    SELECT u.id, u.nom, u.prenom, u.matricule, u.email, u.statut_biometrie,
           p.libelle AS poste_libelle, b.payload_qr,
           b.actif AS badge_actif, u.actif AS employe_actif, u.role
      FROM badges b
      JOIN utilisateurs u ON u.id = b.utilisateur_id
      LEFT JOIN postes p ON p.id = u.poste_id
     WHERE b.jeton_hash = ?
  `, [jetonHash]);

  const employe = lignes[0];
  if (!employe) return { ok: false, message: "Badge inconnu sur ce poste." };
  if (!employe.badge_actif || !employe.employe_actif) {
    return { ok: false, message: "Badge ou employé désactivé." };
  }
  if (employe.role !== "employe") {
    return { ok: false, message: "Seuls les employés peuvent pointer avec un badge." };
  }

  return {
    ok: true,
    message: "Badge reconnu.",
    employe: {
      id: employe.id,
      nom: employe.nom,
      prenom: employe.prenom,
      matricule: employe.matricule,
      email: employe.email,
      poste_libelle: employe.poste_libelle,
      statut_biometrie: employe.statut_biometrie,
      payload_qr: employe.payload_qr,
    },
  };
}

/** Identité d'un employé reconnu par biométrie (sans scan du badge). */
export async function chargerEmployeParId(utilisateurId: string): Promise<EmployeBadge | null> {
  const lignes = await query<EmployeBadge & { actif: number; role: string }>(`
    SELECT u.id, u.nom, u.prenom, u.matricule, u.email, u.statut_biometrie,
           p.libelle AS poste_libelle, b.payload_qr, u.actif, u.role
      FROM utilisateurs u
      LEFT JOIN postes p ON p.id = u.poste_id
      LEFT JOIN badges b ON b.utilisateur_id = u.id AND b.actif = 1
     WHERE u.id = ?
  `, [utilisateurId]);
  const employe = lignes[0];
  if (!employe || employe.actif !== 1 || employe.role !== "employe") return null;
  return {
    id: employe.id,
    nom: employe.nom,
    prenom: employe.prenom,
    matricule: employe.matricule,
    email: employe.email,
    poste_libelle: employe.poste_libelle,
    statut_biometrie: employe.statut_biometrie,
    payload_qr: employe.payload_qr || "",
  };
}

/** Badge d'un employé connecté (évite de ressaisir le QR à chaque pointage). */
export async function chargerBadgeUtilisateur(utilisateurId: string): Promise<string | null> {
  const lignes = await query<{ payload_qr: string }>(
    "SELECT payload_qr FROM badges WHERE utilisateur_id = ? AND actif = 1",
    [utilisateurId],
  );
  return lignes[0]?.payload_qr ?? null;
}

/** Le code d'activation n'est conservé que haché ; comparaison locale. */
export async function verifierCodeActivation(utilisateurId: string, code: string): Promise<boolean> {
  const lignes = await query<{ code_activation_hash: string | null }>(
    "SELECT code_activation_hash FROM utilisateurs WHERE id = ? AND role = 'employe' AND actif = 1",
    [utilisateurId],
  );
  const hashAttendu = lignes[0]?.code_activation_hash;
  if (!hashAttendu || !/^\d{6}$/.test(code.trim())) return false;
  return (await empreinteSha256(code.trim())) === hashAttendu;
}
