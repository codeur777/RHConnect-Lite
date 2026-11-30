/** Hachage local des mots de passe (PBKDF2-SHA256 via WebCrypto). */

import { query } from "./db";

const ITERATIONS = 310_000;
const LONGUEUR_SEL = 16;

function octetsVersBase64(octets: Uint8Array): string {
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire);
}

function base64VersOctets(valeur: string): Uint8Array {
  return Uint8Array.from(atob(valeur), caractere => caractere.charCodeAt(0));
}

async function derive(password: string, sel: Uint8Array): Promise<string> {
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: sel as BufferSource, iterations: ITERATIONS, hash: "SHA-256" },
    cle,
    256,
  );
  return octetsVersBase64(new Uint8Array(bits));
}

export interface MotDePasseHache {
  sel: string;
  hash: string;
}

export async function hacherMotDePasse(password: string): Promise<MotDePasseHache> {
  const sel = crypto.getRandomValues(new Uint8Array(LONGUEUR_SEL));
  return { sel: octetsVersBase64(sel), hash: await derive(password, sel) };
}

export async function verifierMotDePasse(
  password: string,
  sel: string,
  hashAttendu: string,
): Promise<boolean> {
  try {
    const calcule = await derive(password, base64VersOctets(sel));
    return calcule === hashAttendu;
  } catch {
    return false;
  }
}

export interface UtilisateurSession {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  role: "admin" | "employe";
}

const CLE_SESSION = "rhcl_session";
const CLE_TENTATIVES = "rhcl_tentatives";
const MAX_TENTATIVES = 5;
const VERROU_MS = 15 * 60_000;

export function lireIdSession(): string | null {
  return sessionStorage.getItem(CLE_SESSION);
}

export function ecrireIdSession(id: string): void {
  sessionStorage.setItem(CLE_SESSION, id);
}

export function effacerSession(): void {
  sessionStorage.removeItem(CLE_SESSION);
}

/** Recharge l'utilisateur depuis la base : les droits ne sont jamais ceux du stockage. */
export async function chargerUtilisateur(id: string): Promise<UtilisateurSession | null> {
  const lignes = await query<UtilisateurSession>(
    "SELECT id, nom, prenom, email, role FROM utilisateurs WHERE id = ? AND actif = 1",
    [id],
  );
  return lignes[0] ?? null;
}

interface EtatTentatives {
  count: number;
  debut: number;
}

function lireTentatives(): EtatTentatives {
  try {
    const brut = sessionStorage.getItem(CLE_TENTATIVES);
    if (!brut) return { count: 0, debut: Date.now() };
    const etat = JSON.parse(brut) as EtatTentatives;
    if (Date.now() - etat.debut > VERROU_MS) return { count: 0, debut: Date.now() };
    return etat;
  } catch {
    return { count: 0, debut: Date.now() };
  }
}

export function resteVerrouille(): number {
  const etat = lireTentatives();
  if (etat.count < MAX_TENTATIVES) return 0;
  return Math.max(0, Math.ceil((etat.debut + VERROU_MS - Date.now()) / 60_000));
}

export interface ResultatConnexion {
  ok: boolean;
  utilisateur?: UtilisateurSession;
  message: string;
  tentativesRestantes: number;
}

/** Connexion locale de l'Admin : mot de passe haché et verrouillage temporaire. */
export async function connecter(email: string, password: string): Promise<ResultatConnexion> {
  const minutes = resteVerrouille();
  if (minutes > 0) {
    return {
      ok: false,
      message: `Trop d'échecs. Réessayez dans ${minutes} minute(s).`,
      tentativesRestantes: 0,
    };
  }

  const lignes = await query<{
    id: string;
    nom: string;
    prenom: string;
    email: string;
    role: "admin" | "employe";
    pass_hash: string;
    sel: string;
  }>("SELECT id, nom, prenom, email, role, pass_hash, sel FROM utilisateurs WHERE email = ? AND actif = 1", [
    email.trim().toLowerCase(),
  ]);

  const utilisateur = lignes[0];

  /* Les employés n'ont pas de mot de passe : ils pointent avec leur badge et
     leur code d'activation. Seul le compte Admin ouvre une session. */
  if (utilisateur && (utilisateur.role !== "admin" || !utilisateur.pass_hash || !utilisateur.sel)) {
    return {
      ok: false,
      message:
        "Ce compte employé n'a pas de mot de passe : utilisez votre badge sur l'écran de pointage.",
      tentativesRestantes: Math.max(0, MAX_TENTATIVES - lireTentatives().count),
    };
  }

  const valide = utilisateur ? await verifierMotDePasse(password, utilisateur.sel, utilisateur.pass_hash) : false;

  if (!valide || !utilisateur) {
    const etat = lireTentatives();
    etat.count += 1;
    sessionStorage.setItem(CLE_TENTATIVES, JSON.stringify(etat));
    const restantes = Math.max(0, MAX_TENTATIVES - etat.count);
    return {
      ok: false,
      message:
        restantes === 0
          ? "Compte verrouillé pendant 15 minutes."
          : `E-mail ou mot de passe incorrect. ${restantes} tentative(s) restante(s).`,
      tentativesRestantes: restantes,
    };
  }

  sessionStorage.removeItem(CLE_TENTATIVES);
  const session: UtilisateurSession = {
    id: utilisateur.id,
    nom: utilisateur.nom,
    prenom: utilisateur.prenom,
    email: utilisateur.email,
    role: utilisateur.role,
  };
  ecrireIdSession(utilisateur.id);
  return { ok: true, utilisateur: session, message: "Connexion réussie.", tentativesRestantes: MAX_TENTATIVES };
}

/** Règle de mot de passe imposée à la création du compte Admin. */
export function validerMotDePasse(password: string): string | null {
  if (password.length < 12) return "Le mot de passe doit contenir au moins 12 caractères.";
  if (!/[a-z]/.test(password)) return "Ajoutez au moins une lettre minuscule.";
  if (!/[A-Z]/.test(password)) return "Ajoutez au moins une lettre majuscule.";
  if (!/[0-9]/.test(password)) return "Ajoutez au moins un chiffre.";
  return null;
}
