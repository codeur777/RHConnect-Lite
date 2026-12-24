import { useEffect, useRef, useState } from "react";
import { CloseIcon, DocsIcon, DownloadIcon } from "../../icons";

const GUIDE_HREF = "/" + encodeURIComponent("Guide d'utilisation.pdf");
const DOSSIER_IMAGES = "/images/guide/";

interface ImageGuide {
  src: string;
  alt: string;
}

interface SectionGuide {
  id: string;
  titre: string;
  niveau: 1 | 2 | 3;
  paragraphes?: string[];
  /** Captures placées avant le sous-titre / les puces (comme dans le PDF). */
  imagesAvant?: ImageGuide[][];
  sousTitre?: string;
  puces?: string[];
  /** Captures placées après le texte de la section ; chaque tableau est une ligne de 1 ou 2 images. */
  images?: ImageGuide[][];
  /** Captures placées en fin de section (ex. seconde rangée d'illustrations). */
  imagesApres?: ImageGuide[][];
  remarque?: string;
}

const img = (fichier: string, alt: string): ImageGuide => ({ src: DOSSIER_IMAGES + fichier, alt });

/** Version web du « Guide d'utilisation.pdf » : une source unique pour le sommaire et le contenu. */
const SECTIONS_GUIDE: SectionGuide[] = [
  {
    id: "s1",
    titre: "1. Configuration du poste :",
    niveau: 1,
  },
  {
    id: "s1-1",
    titre: "1.1. Configuration du Sheets et code d'activation",
    niveau: 2,
    paragraphes: [
      "La configuration initiale se fait en deux étapes. Aucune donnée n'est enregistrée tant que la configuration n'est pas terminée.",
    ],
    sousTitre: "Configuration du Google Sheet et code d'activation",
    puces: [
      "Ouvrez la page de configuration du poste (https://rhconnect-lite.walterfalisco.workers.dev/configurer).",
      "Saisissez le nom du site (ex. : Siège Lomé).",
      "Choisissez le type de société : Entreprise ou Université.",
      "Collez le lien (ou l'identifiant) du Google Sheet dans le champ prévu.",
      "Saisissez le nom de l'onglet (feuille) tel qu'il apparaît en bas du classeur (ex. : Sheet1).",
      "Partagez le classeur en Éditeur avec le compte de service : id-presence-test@noted-tempo-466021-j0.iam.gserviceaccount.com",
      "Saisissez le code d'activation fourni avec la licence.",
      "Cliquez sur « Tester et continuer ». L'application vérifie l'accès au classeur et le code d'activation.",
    ],
    remarque: "Le code d'activation n'est utilisable qu'une seule fois. Le poste est lié au Google Sheet configuré.",
    images: [
      [img("s1-1.png", "Configuration du Google Sheet et du code d'activation")],
    ],
  },
  {
    id: "s1-2",
    titre: "1.2. Configuration des identifiants admin",
    niveau: 2,
    sousTitre: "Configuration des identifiants administrateur",
    puces: [
      "Renseignez le nom, le prénom et l'e-mail de l'administrateur.",
      "Définissez un mot de passe (12 caractères minimum, avec majuscule, minuscule et chiffre) puis confirmez-le.",
      "Validez pour terminer l'installation. Vous serez redirigé vers l'accueil.",
    ],
    images: [
      [img("s1-2.jpg", "Configuration des identifiants administrateur")],
    ],
  },
  {
    id: "s1-3",
    titre: "1.3. Erreur susceptible d'apparaître et solution",
    niveau: 2,
    paragraphes: [
      "Classeur inaccessible / partage refusé : vérifiez que le Google Sheet est bien partagé en Éditeur avec le compte de service indiqué.",
      "Onglet introuvable : vérifiez le nom exact de l'onglet (en bas du classeur), pas le nom du fichier.",
      "Code d'activation invalide : vérifiez le code saisi et assurez-vous qu'il n'a pas déjà été utilisé.",
      "Lien/identifiant de classeur invalide : collez le lien complet du Google Sheet ou son identifiant.",
    ],
  },
  {
    id: "s2",
    titre: "2. Accueil",
    niveau: 1,
    paragraphes: [
      "L'écran d'accueil permet d'effectuer les pointages et d'accéder à l'administration.",
      "Quatre boutons de pointage sont disponibles : Arrivée, Pause, Reprise, Départ.",
      "Le bouton « Paramètres / Administration » permet d'accéder à l'espace administrateur après connexion.",
      "Un bandeau de synchronisation indique l'état d'envoi des pointages vers Google Sheets (en attente, hors connexion, erreur).",
    ],
    imagesAvant: [
      [img("s2-1.jpg", "Écran d'accueil avec les boutons de pointage")],
    ],
    sousTitre: "Accès administrateur",
    puces: [
      "Cliquez sur « Paramètres / Administration ».",
      "Connectez-vous avec l'e-mail et le mot de passe administrateur définis lors de la configuration.",
      "Après connexion, le menu d'administration est accessible.",
    ],
    images: [
      [img("s2-2.jpg", "Connexion à l'espace administrateur")],
    ],
  },
  {
    id: "s3",
    titre: "3. Accès administratifs",
    niveau: 1,
  },
  {
    id: "s3-1",
    titre: "3.1. Tableau de bord",
    niveau: 2,
    paragraphes: [
      "Le tableau de bord présente une vue d'ensemble de l'activité du poste (indicateurs de présence et de pointages) pour le suivi quotidien.",
    ],
    images: [
      [img("s3-1.jpg", "Tableau de bord administratif")],
    ],
  },
  {
    id: "s3-2",
    titre: "3.2. Pointages administratifs",
    niveau: 2,
    paragraphes: ["Voir la page de pointage et tester les boutons de pointage depuis la page d'administration."],
    images: [
      [img("s3-2.jpg", "Page de pointage administrative")],
    ],
  },
  {
    id: "s3-3",
    titre: "3.3. Pointages",
    niveau: 2,
    paragraphes: [
      "Cette page permet de consulter les pointages enregistrés sur le poste et de suivre leur état de synchronisation.",
    ],
    puces: [
      "Consultez la liste des pointages (horodatage, employé, type, méthode, statut).",
      "Les pointages en attente de validation (badge) peuvent être validés ou rejetés par l'administrateur.",
      "Utilisez « Synchroniser maintenant » pour forcer l'envoi des pointages en attente vers Google Sheets.",
      "Exportez les pointages en Excel (.xlsx) si nécessaire.",
    ],
    remarque: "La synchronisation normale se fait automatiquement en arrière-plan. Le bouton manuel sert en cas de besoin.",
    images: [
      [img("s3-3.jpg", "Liste des pointages et actions de synchronisation")],
    ],
  },
  {
    id: "s3-4",
    titre: "3.4. Notifications",
    niveau: 2,
    paragraphes: [
      "La page Notifications affiche les alertes importantes (par exemple retards ou événements nécessitant l'attention de l'administrateur).",
    ],
    images: [
      [img("s3-4.png", "Page Notifications")],
    ],
  },
  {
    id: "s3-5",
    titre: "3.5. Diagnostics",
    niveau: 2,
    paragraphes: [
      "La page Diagnostics permet de vérifier l'état du poste (connexion, configuration, éléments utiles au dépannage). Utilisez-la en cas de problème de synchronisation ou de configuration.",
    ],
    images: [
      [img("s3-5.jpg", "Page Diagnostics")],
    ],
  },
  {
    id: "s3-6",
    titre: "3.6. Se déconnecter",
    niveau: 2,
    paragraphes: [
      "Pour quitter l'espace administrateur, utilisez l'option de déconnexion du menu. Cela protège l'accès aux paramètres et à la gestion des employés.",
    ],
    images: [
      [img("s3-6-3.jpg", "Option de déconnexion dans le menu")],
    ],
    imagesApres: [
      [
        img("s3-6-1.jpg", "Déconnexion de l'espace administrateur"),
        img("s3-6-2.jpg", "Confirmation de déconnexion"),
      ],
    ],
  },
  {
    id: "s4",
    titre: "4. Gestion des utilisateurs",
    niveau: 1,
  },
  {
    id: "s4-1",
    titre: "4.1. Création des différents postes",
    niveau: 2,
    paragraphes: ["Les postes permettent d'organiser les employés (ex. Enseignant, Personnel administratif)."],
  },
  {
    id: "s4-1-1",
    titre: "4.1.1. Créer un poste",
    niveau: 3,
    puces: [
      "Accédez à Postes > Ajouter un poste.",
      "Renseignez le libellé du poste.",
      "Choisissez le mode (standard ou flexible) selon le besoin.",
      "Enregistrez.",
    ],
    images: [
      [img("s4-1-1.jpg", "Formulaire de création d'un poste")],
    ],
  },
  {
    id: "s4-1-2",
    titre: "4.1.2. Listes des postes",
    niveau: 3,
    paragraphes: [
      "La liste des postes affiche les postes existants. Vous pouvez les consulter, modifier, désactiver ou supprimer.",
    ],
    images: [
      [img("s4-1-2.png", "Liste des postes")],
    ],
  },
  {
    id: "s4-1-3",
    titre: "4.1.3. Modifier un poste",
    niveau: 3,
    paragraphes: ["Dans la liste des postes, ouvrez l'action de modification. Mettez à jour les informations puis enregistrez."],
  },
  {
    id: "s4-1-4",
    titre: "4.1.4. Désactiver un poste",
    niveau: 3,
    paragraphes: [
      "La désactivation retire un poste de l'usage courant sans supprimer son historique. Un poste désactivé peut être réactivé si besoin.",
    ],
  },
  {
    id: "s4-1-5",
    titre: "4.1.5. Supprimer un poste",
    niveau: 3,
    paragraphes: ["La suppression retire le poste. Si le poste est encore utilisé, préférez la désactivation."],
  },
  {
    id: "s4-2",
    titre: "4.2. Création des employés",
    niveau: 2,
  },
  {
    id: "s4-2-1",
    titre: "4.2.1. Créer un employé",
    niveau: 3,
    puces: [
      "Accédez à Employés > Ajouter un employé.",
      "Renseignez le nom, le prénom, l'e-mail et le poste.",
      "Ajoutez la photo de référence (obligatoire) : importez un fichier ou prenez une photo avec la caméra.",
      "Cliquez sur « Créer l'employé et son badge ».",
      "Le badge QR de l'employé est généré. Remettez-le à l'employé.",
    ],
    images: [
      [img("s4-2-1.png", "Formulaire de création d'un employé et de son badge")],
    ],
  },
  {
    id: "s4-2-2",
    titre: "4.2.2. Ajout d'empreinte digitale",
    niveau: 3,
    paragraphes: [
      "Après la création (ou depuis la liste des employés), cliquez sur « Enregistrer la biométrie ».",
    ],
    puces: [
      "Choisissez « Enregistrer l'empreinte ».",
      "Suivez les instructions (posez le même doigt plusieurs fois sur le lecteur).",
    ],
    remarque: "L'agent d'empreinte local doit être installé et démarré sur le poste pour utiliser le lecteur.",
    images: [
      [img("s4-2-2.jpg", "Enregistrement de l'empreinte digitale")],
    ],
  },
  {
    id: "s4-2-3",
    titre: "4.2.3. Ajout de visage",
    niveau: 3,
    paragraphes: [
      "Dans la fenêtre d'enrôlement biométrique, choisissez « Enregistrer le visage ».",
      "Autorisez l'accès à la caméra et suivez les consignes affichées.",
      "Le modèle facial est enregistré localement sur le poste.",
    ],
    images: [
      [img("s4-2-3.jpg", "Enregistrement du visage")],
    ],
  },
  {
    id: "s4-2-4",
    titre: "4.2.4. Listes des employés",
    niveau: 3,
    paragraphes: [
      "La liste des employés permet de rechercher un employé et d'accéder aux actions : modifier, gérer la biométrie, voir le badge/les informations, supprimer.",
    ],
    images: [
      [img("s4-2-4.jpg", "Liste des employés")],
    ],
  },
  {
    id: "s4-2-5",
    titre: "4.2.5. Modifier un employé",
    niveau: 3,
    paragraphes: [
      "Dans la liste des employés, ouvrez « Modifier ». Mettez à jour les informations (nom, prénom, e-mail, poste, photo si nécessaire) puis enregistrez.",
    ],
  },
  {
    id: "s4-2-6",
    titre: "4.2.6. Gérer la biométrie",
    niveau: 3,
    paragraphes: [
      "Depuis la liste des employés, cliquez sur « Gérer la biométrie » pour enregistrer ou remplacer le visage/l'empreinte. Une modalité déjà enregistrée peut être remplacée.",
    ],
  },
  {
    id: "s4-2-7",
    titre: "4.2.7. Supprimer un employé",
    niveau: 3,
    paragraphes: [
      "La suppression retire l'employé du poste. Cette action est définitive ; utilisez-la avec prudence.",
    ],
  },
  {
    id: "s5",
    titre: "5. Pointage employé",
    niveau: 1,
    paragraphes: ["Le pointage se fait depuis l'écran d'accueil."],
    imagesAvant: [
      [img("s5-1.jpg", "Choix du type de pointage")],
    ],
    puces: [
      "L'employé choisit le type de pointage : Arrivée, Pause, Reprise ou Départ.",
      "Il s'identifie selon la méthode disponible : badge QR, visage ou empreinte (selon l'enrôlement).",
      "Le pointage est enregistré localement puis envoyé automatiquement vers Google Sheets en arrière-plan.",
      "En cas de coupure Internet, le pointage est conservé sur le poste et sera synchronisé au retour de la connexion.",
    ],
    remarque:
      "Respectez l'ordre des pointages : une arrivée est nécessaire avant les autres actions. La reprise nécessite une pause préalable. Après un départ, la journée est clôturée (sauf poste flexible).",
    images: [
      [img("s5-2.jpg", "Identification de l'employé lors du pointage")],
    ],
  },
  {
    id: "s6",
    titre: "6. Paramètre",
    niveau: 1,
    paragraphes: ["La page Paramètres regroupe les informations du poste et les actions de maintenance."],
    images: [
      [img("s6.png", "Page Paramètres")],
    ],
  },
  {
    id: "s6-1",
    titre: "6.1. Poste Configuré",
    niveau: 2,
    paragraphes: ["Affiche les informations du poste (site, type de société, onglet, Google Sheet configuré)."],
    images: [
      [img("s6-1.png", "Informations du poste configuré")],
    ],
  },
  {
    id: "s6-2",
    titre: "6.2. Activation et Mise à jour",
    niveau: 2,
    paragraphes: [
      "Affiche l'état de l'activation (quota d'employés, autorisation de mise à jour, date limite).",
    ],
    puces: [
      "Remplacement du code d'activation : saisissez un nouveau code puis cliquez sur « Tester et enregistrer » pour renouveler le quota/l'autorisation sans supprimer les données du poste.",
      "Le bouton « Mettre à jour » est disponible lorsqu'une mise à jour est autorisée et qu'une nouvelle version est prête.",
      "La mise à jour s'applique manuellement.",
      "Après mise à jour, la page se recharge sur la nouvelle version.",
    ],
    images: [
      [img("s6-2.png", "Activation et mise à jour")],
    ],
  },
  {
    id: "s6-3",
    titre: "6.3. Synchronisation google Sheets",
    niveau: 2,
    paragraphes: [
      "Consultez le nombre de pointages en attente/en erreur.",
      "Cliquez sur « Synchroniser maintenant » pour forcer l'envoi.",
      "« Exporter les pointages (.xlsx) » permet de télécharger un export local.",
    ],
    images: [
      [img("s6-3.jpg", "Synchronisation Google Sheets")],
    ],
  },
  {
    id: "s6-4",
    titre: "6.4. Agent d'empreinte",
    niveau: 2,
    paragraphes: [
      "Permet de configurer l'URL/jeton de l'agent local d'empreinte et de tester la connexion au lecteur.",
    ],
    images: [
      [img("s6-4.jpg", "Configuration de l'agent d'empreinte")],
    ],
  },
  {
    id: "s6-5",
    titre: "6.5. Réinitialisation biométrique",
    niveau: 2,
    paragraphes: [
      "Permet de supprimer la biométrie enregistrée localement pour un employé sélectionné, afin de refaire l'enrôlement. L'employé n'est pas supprimé.",
    ],
    images: [
      [img("s6-5.jpg", "Réinitialisation biométrique")],
    ],
  },
  {
    id: "s6-6",
    titre: "6.6. Journal d'audit",
    niveau: 2,
    paragraphes: [
      "Affiche les derniers événements enregistrés sur le poste (actions importantes) pour faciliter le suivi.",
    ],
    images: [
      [img("s6-6.jpg", "Journal d'audit")],
    ],
  },
  {
    id: "s7",
    titre: "7. Autres Recommandations",
    niveau: 1,
    puces: [
      "Conservez l'accès administrateur en lieu sûr.",
      "Vérifiez régulièrement le bandeau de synchronisation sur l'écran d'accueil.",
      "En cas de changement de navigateur/poste ou d'effacement des données du navigateur, la biométrie locale peut devoir être réenregistrée.",
      "Pour l'empreinte digitale, l'agent local doit être démarré avant l'enrôlement ou la vérification.",
    ],
  },
];

/** Rangée de captures d'écran, avec l'ombrage du PDF et agrandissement au clic. */
function RangeeImages({
  rangees,
  onZoom,
}: {
  rangees?: ImageGuide[][];
  onZoom: (image: ImageGuide) => void;
}) {
  if (!rangees?.length) return null;
  return (
    <>
      {rangees.map((images, indexRangée) => (
        <div
          key={indexRangée}
          className={`mt-5 grid gap-4 ${images.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}
        >
          {images.map(image => (
            <button
              key={image.src}
              type="button"
              onClick={() => onZoom(image)}
              title="Agrandir la capture"
              className="group overflow-hidden rounded-xl border border-gray-200 bg-white p-2 shadow-md transition-shadow hover:shadow-lg dark:border-gray-700 dark:bg-gray-800"
            >
              <img
                src={image.src}
                alt={image.alt}
                loading="lazy"
                className="mx-auto block h-auto w-full cursor-zoom-in rounded-lg object-contain"
              />
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

/** Lecteur web du guide : sommaire fixe à gauche, contenu défilant au centre. */
export default function GuideWeb({ onFermer }: { onFermer: () => void }) {
  const [actif, setActif] = useState(SECTIONS_GUIDE[0].id);
  const [zoom, setZoom] = useState<ImageGuide | null>(null);
  const contenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const surTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") {
        if (zoom) setZoom(null);
        else onFermer();
      }
    };
    window.addEventListener("keydown", surTouche);
    const precedent = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", surTouche);
      document.body.style.overflow = precedent;
    };
  }, [onFermer, zoom]);

  const allerA = (id: string) => {
    const conteneur = contenuRef.current;
    const element = document.getElementById(`guide-${id}`);
    setActif(id);
    if (conteneur && element) {
      const haut =
        element.getBoundingClientRect().top -
        conteneur.getBoundingClientRect().top +
        conteneur.scrollTop -
        16;
      conteneur.scrollTo({ top: Math.max(0, haut), behavior: "smooth" });
    }
  };

  const surDefilement = () => {
    const conteneur = contenuRef.current;
    if (!conteneur) return;
    const seuil = conteneur.getBoundingClientRect().top + 64;
    let courant = SECTIONS_GUIDE[0].id;
    for (const section of SECTIONS_GUIDE) {
      const element = document.getElementById(`guide-${section.id}`);
      if (element && element.getBoundingClientRect().top <= seuil) courant = section.id;
    }
    setActif(courant);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guide d'utilisation — RH Connect Lite"
      className="fixed inset-0 z-50 flex flex-col bg-gray-50 dark:bg-gray-950"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center gap-2 text-gray-900 dark:text-white">
          <DocsIcon className="size-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
          <h2 className="text-base font-semibold">Guide d&apos;utilisation — RH Connect Lite</h2>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={GUIDE_HREF}
            download="Guide d'utilisation.pdf"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <DownloadIcon className="size-4" aria-hidden="true" />
            PDF
          </a>
          <button
            type="button"
            onClick={onFermer}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <CloseIcon className="size-4" aria-hidden="true" />
            Fermer
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="w-full shrink-0 border-b border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:w-72 lg:border-b-0 lg:border-r">
          <p className="px-5 pt-4 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Sommaire
          </p>
          <nav
            aria-label="Sommaire du guide"
            className="max-h-52 overflow-y-auto px-3 py-3 lg:max-h-[calc(100vh-9rem)]"
          >
            {SECTIONS_GUIDE.map(section => (
              <button
                key={section.id}
                type="button"
                onClick={() => allerA(section.id)}
                aria-current={actif === section.id ? "location" : undefined}
                style={{ paddingLeft: `${0.6 + (section.niveau - 1) * 0.7}rem` }}
                className={`block w-full rounded-lg py-1.5 pr-2 text-left text-sm transition-colors ${
                  actif === section.id
                    ? "bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
                    : section.niveau === 1
                      ? "font-medium text-gray-800 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-gray-800"
                      : "text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
                }`}
              >
                {section.titre}
              </button>
            ))}
          </nav>
        </aside>

        <div
          ref={contenuRef}
          onScroll={surDefilement}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8"
        >
          <article className="mx-auto max-w-3xl space-y-8 pb-16">
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-8 text-center shadow-sm dark:bg-gray-900">
              <img
                src={DOSSIER_IMAGES + "logo.png"}
                alt="Logo RH Connect Lite"
                className="size-28 object-contain"
              />
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
                Guide d&apos;utilisation de RH Connect Lite
              </h2>
              <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                TOYU TECHNOLOGIES
              </p>
            </div>

            {SECTIONS_GUIDE.map(section => (
              <section
                key={section.id}
                id={`guide-${section.id}`}
                className="scroll-mt-4 rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900"
              >
                <h3
                  className={`font-semibold text-gray-900 dark:text-white ${
                    section.niveau === 1
                      ? "text-xl"
                      : section.niveau === 2
                        ? "text-lg"
                        : "text-base"
                  }`}
                >
                  {section.titre}
                </h3>
                {section.paragraphes?.map((paragraphe, index) => (
                  <p key={index} className="mt-3 text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                    {paragraphe}
                  </p>
                ))}
                <RangeeImages rangees={section.imagesAvant} onZoom={setZoom} />
                {section.sousTitre && (
                  <h4 className="mt-4 text-sm font-semibold text-gray-900 dark:text-white">
                    {section.sousTitre}
                  </h4>
                )}
                {section.puces && (
                  <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-gray-700 dark:text-gray-300">
                    {section.puces.map((puce, index) => (
                      <li key={index}>{puce}</li>
                    ))}
                  </ul>
                )}
                <RangeeImages rangees={section.images} onZoom={setZoom} />
                {section.remarque && (
                  <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                    <strong>Remarque :</strong> {section.remarque}
                  </p>
                )}
                <RangeeImages rangees={section.imagesApres} onZoom={setZoom} />
              </section>
            ))}
          </article>
        </div>
      </div>

      {zoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoom.alt}
          onClick={() => setZoom(null)}
          className="fixed inset-0 z-[60] flex cursor-zoom-out items-center justify-center bg-black/85 p-4"
        >
          <img
            src={zoom.src}
            alt={zoom.alt}
            className="max-h-full max-w-full rounded-xl bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
