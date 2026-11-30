/**
 * Service worker RHConnect Lite.
 * - Navigation : réseau d'abord, puis shell mis en cache (tolérance hors ligne).
 * - Statique, WASM SQLite et modèles face-api : cache d'abord.
 * - API (/api/) : jamais mis en cache (configuration et données fraîches).
 */

const CACHE = "rhconnect-lite-v9";
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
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

self.addEventListener("install", evenement => {
  evenement.waitUntil(
    caches
      .open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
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
          const copie = reponse.clone();
          caches.open(CACHE).then(cache => cache.put("/index.html", copie));
          return reponse;
        })
        .catch(() => caches.match("/index.html").then(reponse => reponse || Response.error())),
    );
    return;
  }

  evenement.respondWith(
    caches.match(requete).then(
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
