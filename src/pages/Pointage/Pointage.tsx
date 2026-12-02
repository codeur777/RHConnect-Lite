import { useCallback, useEffect, useRef, useState } from "react";
import { CameraIcon, FingerprintIcon, UserCircleIcon } from "../../icons";
import AccesAdministration from "../../components/common/AccesAdministration";
import BandeauSynchronisation from "../../components/pointage/BandeauSynchronisation";
import FloatingActions from "../../components/pointage/FloatingActions";
import { useFile } from "../../context/FileContext";
import { useSession } from "../../context/SessionContext";
import { useToast } from "../../context/toast";
import {
  chargerBadgeUtilisateur,
  chargerEmployeParId,
  verifierBadge,
  type EmployeBadge,
} from "../../lib/badge";
import {
  chargerBiometrie,
  identifierEmpreinteAgent,
  identifierVisage,
  listerModalitesBiometrie,
  verifierVisage,
} from "../../lib/biometrie";
import { verifierEmpreinte, testerAgent } from "../../lib/empreinte";
import { verifierAntiTriche } from "../../lib/etatPoste";
import {
  enregistrerPointage,
  LIBELLES_POINTAGE,
  type MethodePointage,
  type PointageCree,
  type TypePointage,
} from "../../lib/pointages";
import { scannerBadgeQr, scanQrDisponible } from "../../lib/qrScan";
import { actualiserNotificationsRetards } from "../../lib/notifications";
import { synchroniserMaintenant } from "../../lib/sync";
import { capturerDescripteurVerification } from "../../lib/visage";

type GenreMessage = "info" | "succes" | "erreur";
type Methode = "visage" | "empreinte";
type Etape = "methode" | "badge" | "validation" | "choix-pointage" | null;

interface Modalites {
  visage: boolean;
  empreinte: boolean;
  visageLisible: boolean;
  empreinteLisible: boolean;
}

interface PointageEnAttente {
  type: TypePointage;
  employe: EmployeBadge;
}

const MODALITES_VIDES: Modalites = {
  visage: false,
  empreinte: false,
  visageLisible: false,
  empreinteLisible: false,
};

const TYPES_POINTAGE: Array<{ type: TypePointage; libelle: string; couleur: string }> = [
  { type: "arrivee", libelle: "Arrivée", couleur: "bg-emerald-600 hover:bg-emerald-700" },
  { type: "pause", libelle: "Pause", couleur: "bg-amber-500 hover:bg-amber-600" },
  { type: "reprise", libelle: "Reprise", couleur: "bg-sky-600 hover:bg-sky-700" },
  { type: "depart", libelle: "Départ", couleur: "bg-slate-700 hover:bg-slate-800" },
];

function texteErreur(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

function libelleMethode(methode: Methode): string {
  return methode === "visage" ? "le visage" : "l'empreinte";
}

function modaliteDisponible(etat: Modalites, methode: Methode): boolean {
  return methode === "visage"
    ? etat.visage && etat.visageLisible
    : etat.empreinte && etat.empreinteLisible;
}

/** Libellé d'état pour l'affichage : absent, enregistré ou illisible. */
function etatModalite(etat: Modalites, methode: Methode): string {
  const present = methode === "visage" ? etat.visage : etat.empreinte;
  if (!present) return "non";
  return modaliteDisponible(etat, methode) ? "oui" : "illisible";
}

/** `kiosque` = écran d'entrée du service, accessible sans session ouverte. */
export default function Pointage({ kiosque = false }: { kiosque?: boolean }) {
  const { utilisateur, deconnecter } = useSession();
  const { rafraichir: rafraichirFile } = useFile();
  const toast = useToast();
  const [employe, setEmploye] = useState<EmployeBadge | null>(null);
  const [modalites, setModalites] = useState<Modalites>(MODALITES_VIDES);
  const [occupe, setOccupe] = useState(false);
  const [consigne, setConsigne] = useState("");
  const [etape, setEtape] = useState<Etape>(null);
  const [typeEnAttente, setTypeEnAttente] = useState<TypePointage | null>(null);
  const [scanActif, setScanActif] = useState(false);
  const [dernierPointage, setDernierPointage] = useState<PointageCree | null>(null);
  const [apercuCamera, setApercuCamera] = useState<"qr" | "visage" | null>(null);
  const controleurScan = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const informer = useCallback(
    (texte: string, genre: GenreMessage = "info") => {
      if (!texte) return;
      if (genre === "erreur") toast.erreur(texte);
      else if (genre === "succes") toast.succes(texte);
      else toast.attention(texte);
    },
    [toast],
  );

  const reinitialiser = useCallback(() => {
    setEtape(null);
    setTypeEnAttente(null);
    setEmploye(null);
    setModalites(MODALITES_VIDES);
  }, []);

  /** Fin d'une session de pointage : les données de la personne quittent l'écran. */
  const annulerPointage = useCallback(() => {
    reinitialiser();
  }, [reinitialiser]);

  const actualiserModalites = useCallback(async (utilisateurId: string): Promise<Modalites> => {
    const etat = await listerModalitesBiometrie(utilisateurId);
    setModalites(etat);
    return etat;
  }, []);

  /**
   * Rappel informatif : l'enrôlement se fait uniquement côté Admin, depuis la
   * liste des employés. Aucun ajout de biométrie n'est proposé au pointage.
   */
  const signalerManque = useCallback(
    (etat: Modalites, cible: EmployeBadge) => {
      const manquants: Methode[] = [];
      const illisibles: Methode[] = [];
      if (!etat.visage) manquants.push("visage");
      else if (!etat.visageLisible) illisibles.push("visage");
      if (!etat.empreinte) manquants.push("empreinte");
      else if (!etat.empreinteLisible) illisibles.push("empreinte");

      const disponible = modaliteDisponible(etat, "visage") || modaliteDisponible(etat, "empreinte");

      if (!disponible) {
        const details = [
          ...manquants.map(methode => `${libelleMethode(methode)} n'est pas enregistré`),
          ...illisibles.map(
            methode =>
              `${libelleMethode(methode)} est illisible (clé locale perdue ou donnée corrompue)`,
          ),
        ].join(" ; ");
        toast.erreur(
          `Biométrie indisponible pour ${cible.prenom} ${cible.nom} : ${details}. L'administrateur doit ${
            illisibles.length ? "réinitialiser puis " : ""
          }enrôler l'employé depuis la liste des employés.`,
        );
        return;
      }

      if (illisibles.length) {
        toast.attention(
          `Biométrie partiellement illisible pour ${cible.prenom} ${cible.nom} : ${illisibles
            .map(libelleMethode)
            .join(" et ")}. Le pointage reste possible avec l'autre modalité.`,
        );
        return;
      }

      if (manquants.length) {
        const liste =
          manquants.length === 2 ? "le visage et l'empreinte" : libelleMethode(manquants[0]);
        toast.attention(
          `Biométrie incomplète pour ${cible.prenom} ${cible.nom} : ${liste} n'est pas enregistré. L'administrateur peut compléter l'enrôlement depuis la liste des employés.`,
        );
      }
    },
    [toast],
  );

  useEffect(() => {
    let actif = true;
    (async () => {
      if (utilisateur?.role === "employe") {
        const badge = await chargerBadgeUtilisateur(utilisateur.id);
        if (!actif) return;
        if (!badge) {
          informer("Aucun badge actif n'est associé à votre compte. Contactez l'administrateur.", "erreur");
          return;
        }
        const verification = await verifierBadge(badge);
        if (!actif || !verification.ok || !verification.employe) return;
        setEmploye(verification.employe);
        const etat = await actualiserModalites(verification.employe.id);
        if (actif) signalerManque(etat, verification.employe);
      }

      const antiTriche = await verifierAntiTriche();
      if (actif && !antiTriche.ok) informer(antiTriche.message, "erreur");
    })().catch(erreur => {
      if (actif) informer(texteErreur(erreur), "erreur");
    });
    return () => {
      actif = false;
      controleurScan.current?.abort();
    };
  }, [utilisateur?.id, utilisateur?.role, informer, actualiserModalites, signalerManque]);

  /** Vérifie le QR puis ouvre l'étape adaptée aux modalités déjà enregistrées. */
  async function appliquerBadge(charge: string): Promise<boolean> {
    const texte = charge.trim();
    const verification = await verifierBadge(texte);
    if (!verification.ok || !verification.employe) {
      informer(verification.message, "erreur");
      setEmploye(null);
      return false;
    }
    const cible = verification.employe;
    const etat = await actualiserModalites(cible.id);
    setEmploye(cible);
    informer(`Badge reconnu : ${cible.prenom} ${cible.nom}.`, "succes");
    const complet =
      modaliteDisponible(etat, "visage") && modaliteDisponible(etat, "empreinte");
    const auMoinsUne =
      modaliteDisponible(etat, "visage") || modaliteDisponible(etat, "empreinte");

    if (!auMoinsUne) {
      annulerPointage();
      signalerManque(etat, cible);
      return true;
    }

    if (!typeEnAttente) {
      if (!complet) {
        signalerManque(etat, cible);
      }
      setEtape("choix-pointage");
    } else if (complet) {
      /* Visage ET empreinte présents : le badge suffit, sans nouvelle capture. */
      setOccupe(true);
      try {
        await finaliserPointage({ type: typeEnAttente, employe: cible }, "badge");
      } catch (erreur) {
        informer(texteErreur(erreur), "erreur");
      } finally {
        setOccupe(false);
      }
    } else {
      signalerManque(etat, cible);
      setEtape("validation");
    }
    return true;
  }

  async function lancerScan() {
    if (!scanQrDisponible()) {
      informer("Scan natif indisponible sur ce navigateur : utilisez un navigateur Chromium récent.", "erreur");
      return;
    }
    const controleur = new AbortController();
    controleurScan.current = controleur;
    setScanActif(true);
    setApercuCamera("qr");
    try {
      const charge = await scannerBadgeQr({
        signal: controleur.signal,
        onEtape: etape => setConsigne(etape),
        video: videoRef.current,
      });
      await appliquerBadge(charge);
    } catch (erreur) {
      informer(texteErreur(erreur), "erreur");
    } finally {
      setScanActif(false);
      setApercuCamera(null);
      setConsigne("");
      controleurScan.current = null;
    }
  }

  /** Clic sur Arrivée/Pause/Reprise/Départ : on propose d'abord les 3 méthodes. */
  async function preparerPointage(type: TypePointage) {
    if (occupe || etape) return;
    setOccupe(true);
    try {
      const antiTriche = await verifierAntiTriche();
      if (!antiTriche.ok) throw new Error(antiTriche.message);
      setTypeEnAttente(type);
      setEtape("methode");
    } catch (erreur) {
      informer(texteErreur(erreur), "erreur");
    } finally {
      setOccupe(false);
    }
  }

  /**
   * Depuis la popup « biométrie complète » : l'employé est déjà identifié,
   * on passe directement à la validation du pointage choisi.
   */
  async function demarrerPointageIdentifie(type: TypePointage) {
    if (!employe || occupe) return;
    setOccupe(true);
    try {
      const antiTriche = await verifierAntiTriche();
      if (!antiTriche.ok) throw new Error(antiTriche.message);
      setTypeEnAttente(type);
      const etat = await actualiserModalites(employe.id);
      if (
        modaliteDisponible(etat, "visage") &&
        modaliteDisponible(etat, "empreinte")
      ) {
        /* Badge seul autorisé : visage ET empreinte sont utilisables. */
        await finaliserPointage({ type, employe }, "badge");
      } else if (
        modaliteDisponible(etat, "visage") ||
        modaliteDisponible(etat, "empreinte")
      ) {
        setEtape("validation");
      } else {
        signalerManque(etat, employe);
        annulerPointage();
      }
    } catch (erreur) {
      informer(texteErreur(erreur), "erreur");
    } finally {
      setOccupe(false);
    }
  }

  /**
   * Identification directe : la caméra ou le lecteur s'active immédiatement,
   * puis la biométrie est comparée à tous les employés enrôlés. Le message
   * « aucune correspondance » n'arrive qu'après une vraie tentative.
   */
  async function choisirMethodeDirecte(methode: Methode) {
    if (!typeEnAttente) {
      informer("Choisissez d'abord le type de pointage.", "erreur");
      return;
    }
    if (occupe) return;
    setOccupe(true);
    informer("");
    setConsigne(
      methode === "visage" ? "Préparation de la caméra…" : "Placez le doigt sur le lecteur…",
    );
    try {
      let identification: {
        ok: boolean;
        utilisateurId?: string;
        message: string;
        tentative?: boolean;
      };
      if (methode === "visage") {
        setApercuCamera("visage");
        const descripteur = await capturerDescripteurVerification(setConsigne, videoRef.current);
        identification = await identifierVisage(descripteur);
      } else {
        identification = await identifierEmpreinteAgent();
      }

      const cible = identification.utilisateurId
        ? await chargerEmployeParId(identification.utilisateurId)
        : null;
      if (!identification.ok || !cible) {
        informer(
          identification.tentative === false
            ? identification.message
            : "Aucune correspondance : identifiez-vous d'abord avec votre badge.",
          "erreur",
        );
        return;
      }

      const etat = await actualiserModalites(cible.id);
      if (!etat[methode]) {
        informer(
          `Aucune correspondance : ${cible.prenom} n'a pas enregistré ${libelleMethode(methode)}.`,
          "erreur",
        );
        return;
      }

      setEmploye(cible);
      informer(identification.message, "succes");
      await finaliserPointage({ type: typeEnAttente, employe: cible }, methode);
    } catch (erreur) {
      informer(texteErreur(erreur), "erreur");
    } finally {
      setOccupe(false);
      setApercuCamera(null);
      setConsigne("");
    }
  }

  /** Écriture du pointage puis synchronisation immédiate. */
  async function finaliserPointage(
    attente: PointageEnAttente,
    methode: MethodePointage,
  ): Promise<void> {
    setConsigne("Écriture du pointage…");
    const resultat = await enregistrerPointage({
      utilisateurId: attente.employe.id,
      type: attente.type,
      methode,
    });
    if (!resultat.ok || !resultat.pointage) throw new Error(resultat.message);
    setDernierPointage(resultat.pointage);
    reinitialiser();
    /* Le bandeau doit afficher le nouveau pointage sans attendre son minuteur. */
    rafraichirFile().catch(() => undefined);

    /* Une arrivée tardive devient immédiatement une notification Admin. */
    try {
      await actualiserNotificationsRetards();
    } catch {
      /* La notification sera rattrapée à la prochaine lecture de la base. */
    }

    const synchronisation = await synchroniserMaintenant({ declencheur: "pointage" });
    informer(
      synchronisation.ok
        ? `${resultat.message} ${synchronisation.message}`
        : `${resultat.message} Synchronisation différée : ${synchronisation.message}`,
      "succes",
    );
  }

  async function verifierEtEnregistrer(attente: PointageEnAttente, methode: Methode) {
    if (occupe) return;
    setOccupe(true);
    setConsigne(methode === "visage" ? "Préparation de la caméra…" : "Connexion à l'agent local…");
    informer("");
    try {
      if (methode === "visage") {
        setApercuCamera("visage");
        const descripteur = await capturerDescripteurVerification(setConsigne, videoRef.current);
        const resultat = await verifierVisage(attente.employe.id, descripteur);
        if (!resultat.ok) throw new Error(resultat.message);
      } else {
        const biometrie = await chargerBiometrie(attente.employe.id, "empreinte");
        if (!biometrie || biometrie.modele.type !== "empreinte") {
          throw new Error("Aucune correspondance : aucune empreinte enregistrée sur ce poste.");
        }
        const sante = await testerAgent();
        if (!sante.ok) throw new Error(`Lecteur indisponible : ${sante.message}`);
        setConsigne("Placez le doigt sur le lecteur…");
        const resultat = await verifierEmpreinte({
          templates: biometrie.modele.templates,
          lecteur_id_enrole: biometrie.lecteur_id,
        });
        if (!resultat.ok) throw new Error(resultat.message);
      }
      await finaliserPointage(attente, methode);
    } catch (erreur) {
      informer(texteErreur(erreur), "erreur");
    } finally {
      setOccupe(false);
      setApercuCamera(null);
      setConsigne("");
    }
  }

  const libelleAction = typeEnAttente ? LIBELLES_POINTAGE[typeEnAttente] : "";

  return (
    <div
      className={
        kiosque
          ? "mx-auto w-full max-w-5xl space-y-6 px-4 pb-28 pt-6 sm:px-6 lg:px-8"
          : "space-y-6 pb-10"
      }
    >
      <BandeauSynchronisation />

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {kiosque ? "Accueil du service" : "Pointage"}
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {kiosque
              ? "Choisissez votre action, puis identifiez-vous avec le badge ou la biométrie."
              : `Écran de pointage · ${utilisateur?.prenom ?? ""} ${utilisateur?.nom ?? ""} · ${
                  utilisateur?.role === "admin" ? "Administrateur" : "Employé"
                }`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AccesAdministration />
          {!kiosque && (
            <button
              type="button"
              onClick={deconnecter}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
            >
              Se déconnecter
            </button>
          )}
        </div>
      </header>

      <FloatingActions onPointage={preparerPointage} occupe={occupe || !!etape} />

      <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
        <h2 className="font-semibold text-gray-900 dark:text-white">Identification par badge</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Présentez le QR du badge devant la caméra. Le jeton est vérifié par empreinte SHA-256, jamais
          par simple lecture du QR. Aucune saisie de code n'est demandée.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={lancerScan}
            disabled={scanActif || occupe}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {scanActif ? (
              "Scan en cours…"
            ) : (
              <>
                <CameraIcon className="size-4" aria-hidden="true" />
                Scanner le QR
              </>
            )}
          </button>
          {scanActif && (
            <button
              type="button"
              onClick={() => controleurScan.current?.abort()}
              className="rounded-lg border border-red-300 px-4 py-2 text-sm text-red-600 dark:border-red-700"
            >
              Annuler
            </button>
          )}
        </div>

        {employe && (
          <div className="mt-4 rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700">
            <p className="font-semibold text-gray-900 dark:text-white">
              {employe.prenom} {employe.nom}
            </p>
            <p className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
              Matricule : {employe.matricule || "—"}
            </p>
            <p className="text-gray-500 dark:text-gray-400">
              {employe.poste_libelle || "Sans poste"} · biométrie :{" "}
              {employe.statut_biometrie === "enrole" ? "enrôlée" : "non enrôlée"} · visage :{" "}
              {etatModalite(modalites, "visage")} · empreinte :{" "}
              {etatModalite(modalites, "empreinte")}
            </p>
          </div>
        )}

        {dernierPointage && (
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Dernier pointage : {LIBELLES_POINTAGE[dernierPointage.type]} · {dernierPointage.methode} ·{" "}
            {new Date(dernierPointage.detected_at).toLocaleString("fr-FR")}
          </p>
        )}
      </section>

      <section className="rounded-2xl bg-white p-6 text-sm text-gray-600 shadow-sm dark:bg-gray-900 dark:text-gray-300">
        <h2 className="font-semibold text-gray-900 dark:text-white">Règles du poste</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>L'enrôlement biométrique est réalisé par l'administrateur depuis la liste des employés ; il peut être fait après la création du compte.</li>
          <li>Le badge seul valide le pointage uniquement si le visage ET l'empreinte sont enregistrés ; sinon une vérification biométrique reste obligatoire.</li>
          <li>Les méthodes non enregistrées retournent « aucune correspondance » après comparaison réelle.</li>
          <li>Le visage utilise trois poses et des descripteurs chiffrés : aucune photo n'est conservée.</li>
          <li>L'empreinte reste sur le poste via l'agent local et le lecteur USB ; un lecteur indisponible est signalé.</li>
        </ul>
      </section>

      {etape === "methode" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-900">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              Choisir la méthode — {libelleAction}
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Scannez le badge pour identifier l'employé, ou lancez directement la caméra ou le lecteur :
              la biométrie sera comparée à tous les employés enrôlés.
            </p>
            <div className="mt-5 grid gap-3">
              <button
                type="button"
                onClick={() => setEtape("badge")}
                className="inline-flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-left text-sm font-semibold text-indigo-900 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100"
              >
                <CameraIcon className="size-5" aria-hidden="true" />
                Scanner le badge QR
              </button>
              <button
                type="button"
                onClick={() => choisirMethodeDirecte("empreinte")}
                className="inline-flex items-center gap-3 rounded-xl border border-gray-300 px-4 py-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-100 dark:hover:bg-gray-800"
              >
                <FingerprintIcon className="size-5" aria-hidden="true" />
                Empreinte digitale
              </button>
              <button
                type="button"
                onClick={() => choisirMethodeDirecte("visage")}
                className="inline-flex items-center gap-3 rounded-xl border border-gray-300 px-4 py-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-100 dark:hover:bg-gray-800"
              >
                <UserCircleIcon className="size-5" aria-hidden="true" />
                Reconnaissance faciale
              </button>
              <button
                type="button"
                onClick={reinitialiser}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 dark:border-gray-700"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {etape === "badge" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-900">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Badge de pointage</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Présentez le QR du badge devant la caméra. Aucun code n'est à saisir.
            </p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={lancerScan}
                disabled={scanActif}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <CameraIcon className="size-4" aria-hidden="true" />
                Scanner le QR
              </button>
            </div>
            <button
              type="button"
              onClick={reinitialiser}
              className="mt-5 rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 dark:border-gray-700"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {etape === "choix-pointage" && employe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-900">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              Pointage de {employe.prenom} {employe.nom}
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {[
                modaliteDisponible(modalites, "visage") ? "visage" : null,
                modaliteDisponible(modalites, "empreinte") ? "empreinte" : null,
              ]
                .filter(Boolean)
                .join(" et ")}{" "}
              disponible(s). Choisissez le type de pointage à valider.
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {TYPES_POINTAGE.map(({ type, libelle, couleur }) => (
                <button
                  key={type}
                  type="button"
                  disabled={occupe}
                  onClick={() => demarrerPointageIdentifie(type)}
                  className={`rounded-xl px-4 py-3 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-40 ${couleur}`}
                >
                  {libelle}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={annulerPointage}
              className="mt-4 w-full rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 dark:border-gray-700"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {etape === "validation" && employe && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-900">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
              Vérifier l'identité — {libelleAction}
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Choisissez la méthode enregistrée pour valider le pointage de {employe.prenom}.
            </p>
            <div className="mt-5 grid gap-3">
              {(
                [
                  { methode: "visage" as const, icone: <UserCircleIcon className="size-5" aria-hidden="true" /> },
                  { methode: "empreinte" as const, icone: <FingerprintIcon className="size-5" aria-hidden="true" /> },
                ].map(({ methode, icone }) => (
                    <button
                      key={methode}
                      type="button"
                      disabled={!modalites[methode]}
                      onClick={() =>
                        verifierEtEnregistrer({ type: typeEnAttente!, employe }, methode)
                      }
                      className="inline-flex items-center gap-3 rounded-xl border border-gray-300 px-4 py-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-100 dark:hover:bg-gray-800"
                    >
                      {icone}
                      {methode === "visage" ? "Visage" : "Empreinte"}
                      {!modalites[methode] && <span className="ml-auto text-xs font-normal">non enregistré</span>}
                    </button>
                  ))
              )}
              <button
                type="button"
                onClick={reinitialiser}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-500 dark:border-gray-700"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        className={
          apercuCamera
            ? "fixed bottom-6 left-6 z-[70] w-64 overflow-hidden rounded-2xl bg-gray-900 p-2 text-white shadow-2xl"
            : "hidden"
        }
        aria-hidden={!apercuCamera}
      >
        <video
          ref={videoRef}
          className="aspect-video w-full rounded-lg bg-black object-cover"
          muted
          playsInline
          autoPlay
        />
        <p className="mt-2 text-xs font-medium">
          {apercuCamera === "qr" ? "Scan du badge en direct" : "Caméra faciale en direct"}
          {consigne ? ` — ${consigne}` : ""}
        </p>
      </div>

      {occupe && consigne && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="rounded-2xl bg-gray-900 px-6 py-5 text-center text-white shadow-xl">
            <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            <p className="text-sm font-medium">{consigne}</p>
            <p className="mt-1 text-xs text-gray-300">Aucune image ni photo n'est enregistrée.</p>
          </div>
        </div>
      )}
    </div>
  );
}
