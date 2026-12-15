/**
 * Service worker RHConnect Lite.
 * - Navigation : shell mis en cache d'abord (gel strict de la version), réseau
 *   seulement si le cache est vide (première visite) ou en secours.
 *   Le shell est servi depuis la clé « / » : Cloudflare redirige
 *   `/index.html` vers `/` (307) et une réponse issue d'une redirection ne peut
 *   pas servir une navigation (Chrome affiche ERR_FAILED).
 * - Installation : shell + manifeste de build complet (bundles hachés, WASM,
 *   modèles face-api) pour qu'un premier démarrage hors connexion fonctionne.
 * - Worker SQLite et WASM : réseau d'abord, cache en secours hors connexion.
 *   Sans cela, une ancienne version du worker (schéma SQLite périmé) restait
 *   servie depuis le cache après un déploiement.
 * - Autres statiques et modèles face-api : cache d'abord.
 * - API (/api/) : jamais mis en cache (configuration et données fraîches).
 * - version.json : toujours réseau, pour que « Mettre à jour » voie la version
 *   réellement déployée.
 *
 * IMPORTANT — mise à jour manuelle uniquement : une nouvelle version s'installe
 * et attend. Elle ne prend la main que lorsque l'application envoie
 * `SKIP_WAITING` (bouton « Mettre à jour » de Paramètres). La transition
 * automatique a servi une seule fois (v1.1.0) pour sortir de l'ancien service
 * worker ; elle reste désormais désactivée.
 */

/* Le nom du cache est injecté au build (version + horodatage, voir
   `vite.config.ts`) : chaque livraison crée un cache distinct, sans risque
   d'oubli. L'activation supprime alors les anciens caches. */
const CACHE = "rhconnect-lite-v__RHCL_CACHE__";
/* Exception de secours pour les postes déjà installés bloqués par l'ancien
   cache 1.2.0 (ERR_FAILED à la navigation). L'activation automatique leur
   permet de récupérer sans action manuelle. À repasser à `false` dans une
   livraison ultérieure, une fois les clients 1.2.0 réparés. */
const TRANSITION_AUTO = true;
const MANIFESTE = "/precache-manifest.json";
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/images/logo/rhconnect-lite.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/vendor/sqlite/sqlite3.mjs",
  "/vendor/sqlite/sqlite3.wasm",
  "/vendor/sqlite/sqlite3-opfs-async-proxy.js",
  "/workers/sqlite-worker.js",
  "/models/face-api/tiny_face_detector_model-weights_manifest.json",
  "/models/face-api/tiny_face_detector_model-shard1",
  "/models/face-api/face_landmark_68_model-weights_manifest.json",
  "/models/face-api/face_landmark_68_model-shard1",
  "/models/face-api/face_recognition_model-weights_manifest.json",
  "/models/face-api/face_recognition_model-shard1",
  "/models/face-api/face_recognition_model-shard2",
];

/**
 * Met en cache le shell puis tous les fichiers listés par le build. Chaque
 * entrée est indépendante : un fichier absent ne bloque pas l'installation.
 */
async function precacher() {
  const cache = await caches.open(CACHE);
  const urls = new Set(SHELL);

  try {
    const reponse = await fetch(MANIFESTE, { cache: "no-store" });
    if (reponse.ok) {
      const liste = await reponse.json();
      if (Array.isArray(liste)) {
        for (const url of liste) {
          if (typeof url === "string" && url.startsWith("/")) urls.add(url);
        }
      }
    }
  } catch {
    /* Hors connexion pendant l'installation : le shell seul suffit. */
  }

  await Promise.all([...urls].map(url => cache.add(url).catch(() => undefined)));

  /* Cloudflare répond 307 sur `/index.html` → `/`. `cache.add` suit la
     redirection et stocke une réponse marquée `redirected` : Chrome refuse
     alors de l'utiliser pour une navigation (ERR_FAILED). On réécrit l'entrée
     `/index.html` avec la réponse propre de `/`, qui n'est pas une redirection. */
  try {
    const racine =
      (await cache.match("/", { ignoreVary: true })) ||
      (await fetch("/", { cache: "no-store" }));
    if (racine && racine.ok && !racine.redirected) {
      await cache.put("/index.html", racine.clone());
    }
  } catch {
    /* Hors connexion : on conserve ce qui a pu être mis en cache. */
  }
}

self.addEventListener("install", evenement => {
  evenement.waitUntil(
    precacher().then(() => {
      /* Mise à jour manuelle : on attend le message SKIP_WAITING. Seule la
         première livraison de ce mécanisme s'active automatiquement. */
      if (TRANSITION_AUTO) return self.skipWaiting();
      return undefined;
    }),
  );
});

self.addEventListener("message", evenement => {
  if (evenement.data && evenement.data.type === "SKIP_WAITING") {
    evenement.waitUntil(self.skipWaiting());
  }
});

self.addEventListener("activate", evenement => {
  evenement.waitUntil(
    caches
      .keys()
      .then(cles =>
        Promise.all(cles.filter(cle => cle !== CACHE).map(cle => caches.delete(cle))),
      )
      .then(() => self.clients.claim()),
  );
});

/**
 * Shell HTML à servir pour une navigation. On privilégie la clé « / » : sa
 * réponse n'est jamais le résultat d'une redirection, contrairement à
 * `/index.html` (307 de Cloudflare). Une réponse `redirected` est écartée car
 * elle provoquerait `ERR_FAILED` sur une navigation.
 */
async function reponseShell() {
  const racine = await caches.match("/", { ignoreVary: true });
  if (racine && !racine.redirected) return racine;
  const index = await caches.match("/index.html", { ignoreVary: true });
  if (index && !index.redirected) return index;
  return undefined;
}

self.addEventListener("fetch", evenement => {
  const requete = evenement.request;
  if (requete.method !== "GET") return;

  const url = new URL(requete.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  /* La version déployée doit toujours venir du réseau : c'est elle que le
     bouton « Mettre à jour » compare à la version installée. */
  if (url.pathname === "/version.json") {
    evenement.respondWith(
      fetch(requete, { cache: "no-store" }).catch(() =>
        caches.match(requete, { ignoreVary: true }).then(cachee => cachee || Response.error()),
      ),
    );
    return;
  }

  if (requete.mode === "navigate") {
    /* Gel strict : le shell en cache correspond à la version installée. Une
       nouvelle version n'est visible qu'après activation du nouveau service
       worker (bouton « Mettre à jour »). */
    evenement.respondWith(
      reponseShell().then(cachee => {
        if (cachee) return cachee;
        return fetch(requete)
          .then(reponse => {
            /* Un portail captif ou une passerelle peut répondre 5xx. */
            if (!reponse.ok) return reponse;
            const pourRacine = reponse.clone();
            const pourIndex = reponse.clone();
            caches.open(CACHE).then(cache => {
              cache.put("/", pourRacine);
              cache.put("/index.html", pourIndex);
            });
            return reponse;
          })
          .catch(() => Response.error());
      }),
    );
    return;
  }

  /* Le worker SQLite et son moteur WASM doivent toujours refléter le dernier
     déploiement : le cache ne sert qu'en secours hors connexion. */
  if (url.pathname.startsWith("/workers/") || url.pathname.startsWith("/vendor/sqlite/")) {
    evenement.respondWith(
      fetch(requete).then(reponseServeur => {
        if (reponseServeur.ok) {
          const copie = reponseServeur.clone();
          caches.open(CACHE).then(cache => cache.put(requete, copie));
        }
        return reponseServeur;
      }).catch(() =>
        caches
          .match(requete, { ignoreVary: true, ignoreSearch: true })
          .then(cachee => cachee || Response.error()),
      ),
    );
    return;
  }

  /* `ignoreVary` : certains hébergeurs ajoutent `Vary: Origin`. Sans cette
     option, un bundle pourtant en cache repart sur le réseau (et échoue hors
     connexion) parce que la requête du navigateur porte un en-tête `Origin`. */
  evenement.respondWith(
    caches.match(requete, { ignoreVary: true }).then(
      reponse =>
        reponse ||
        fetch(requete).then(reponseServeur => {
          if (reponseServeur.ok) {
            const copie = reponseServeur.clone();
            caches.open(CACHE).then(cache => cache.put(requete, copie));
          }
          return reponseServeur;
        }),
    ),
  );
});
