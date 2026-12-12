/**
 * Service worker RHConnect Lite.
 * - Navigation : shell mis en cache d'abord (gel strict de la version), réseau
 *   seulement si le cache est vide (première visite) ou en secours.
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
 * `SKIP_WAITING` (bouton « Mettre à jour » de Paramètres). Exception unique :
 * le déploiement qui introduit ce mécanisme passe par `TRANSITION_AUTO`, puis
 * cette constante doit être remise à `false` à la livraison suivante.
 */

/* Toute modification de ce fichier ou du worker SQLite impose d'incrémenter
   cette version : l'activation supprime alors les anciens caches. */
const CACHE = "rhconnect-lite-v20";
/* Transition one-shot depuis l'ancien service worker (auto-actualisation).
   À passer à false dès que cette version est déployée. */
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
      caches.match("/index.html", { ignoreVary: true }).then(cachee => {
        if (cachee) return cachee;
        return fetch(requete)
          .then(reponse => {
            /* Un portail captif ou une passerelle peut répondre 5xx. */
            if (!reponse.ok) return reponse;
            const copie = reponse.clone();
            caches.open(CACHE).then(cache => cache.put("/index.html", copie));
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
