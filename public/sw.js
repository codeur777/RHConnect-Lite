/**
 * Service worker RHConnect Lite.
 * - Navigation : réseau d'abord, puis shell mis en cache (tolérance hors ligne).
 * - Installation : shell + manifeste de build complet (bundles hachés, WASM,
 *   modèles face-api) pour qu'un premier démarrage hors connexion fonctionne.
 * - Worker SQLite et WASM : réseau d'abord, cache en secours hors connexion.
 *   Sans cela, une ancienne version du worker (schéma SQLite périmé) restait
 *   servie depuis le cache après un déploiement.
 * - Autres statiques et modèles face-api : cache d'abord.
 * - API (/api/) : jamais mis en cache (configuration et données fraîches).
 */

/* Toute modification de ce fichier ou du worker SQLite impose d'incrémenter
   cette version : l'activation supprime alors les anciens caches. */
const CACHE = "rhconnect-lite-v14";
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
  evenement.waitUntil(precacher().then(() => self.skipWaiting()));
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

  if (requete.mode === "navigate") {
    evenement.respondWith(
      fetch(requete)
        .then(reponse => {
          /* Un portail captif ou une passerelle peut répondre 5xx : le shell
             en cache reste plus utile que la page d'erreur. */
          if (reponse.status >= 500) {
            return caches
              .match("/index.html", { ignoreVary: true })
              .then(cachee => cachee || reponse);
          }
          const copie = reponse.clone();
          caches.open(CACHE).then(cache => cache.put("/index.html", copie));
          return reponse;
        })
        .catch(() =>
          caches.match("/index.html", { ignoreVary: true }).then(cachee => cachee || Response.error()),
        ),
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
