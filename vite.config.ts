import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import { NOTES_LIVRAISONS } from "./src/lib/notesVersion";

// https://vite.dev/config/
const PAQUET = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };
const VERSION_APP = PAQUET.version;
const MAINTENANT = new Date();
const DATE_BUILD = `${String(MAINTENANT.getDate()).padStart(2, "0")}/${String(
  MAINTENANT.getMonth() + 1,
).padStart(2, "0")}/${MAINTENANT.getFullYear()}`;
/** Identifiant unique de build : version + horodatage à la seconde. */
const ID_BUILD = `${VERSION_APP}-${MAINTENANT.toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "")}`;
const EN_TETES_OPFS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

/**
 * Chrome refuse une réponse 304 (sans corps) pour le script module d'un Worker.
 * On désactive donc toute revalidation conditionnelle sur le worker SQLite et
 * ses fichiers WASM, en dev comme en preview.
 */
function sansRevalidation(): Plugin {
  const appliquer = (serveur: ViteDevServer | PreviewServer) => {
    serveur.middlewares.use((requete, reponse, suivant) => {
      const chemin = (requete.url || "").split("?")[0];
      if (chemin.startsWith("/workers/") || chemin.startsWith("/vendor/sqlite/")) {
        delete requete.headers["if-none-match"];
        delete requete.headers["if-modified-since"];
        reponse.setHeader("Cache-Control", "no-store");
      }
      suivant();
    });
  };

  return {
    name: "rhcl-worker-sans-revalidation",
    configureServer: appliquer,
    configurePreviewServer: appliquer,
  };
}

/**
 * Prépare `dist/version.json` et personnalise `dist/sw.js` après le build :
 * - `version.json` sert au bouton « Mettre à jour » (le service worker le sert
 *   toujours depuis le réseau, jamais depuis son cache) ;
 * - le nom du cache du service worker reçoit l'identifiant unique de build :
 *   chaque livraison dispose ainsi de son propre cache, sans incrément manuel.
 */
function fichierVersion(): Plugin {
  let dossier = "";
  return {
    name: "rhcl-version",
    apply: "build",
    configResolved(configuration) {
      dossier = resolve(configuration.root, configuration.build.outDir);
    },
    closeBundle() {
      const notes = NOTES_LIVRAISONS.find(item => item.version === VERSION_APP)?.notes ?? [];
      writeFileSync(
        join(dossier, "version.json"),
        `${JSON.stringify({ version: VERSION_APP, buildDate: DATE_BUILD, notes, historique: NOTES_LIVRAISONS }, null, 2)}\n`,
      );

      const cheminServiceWorker = join(dossier, "sw.js");
      const source = readFileSync(cheminServiceWorker, "utf8");
      const personnalise = source.replaceAll("__RHCL_CACHE__", ID_BUILD);
      if (personnalise.includes("__RHCL_CACHE__")) {
        throw new Error("Le marqueur __RHCL_CACHE__ du service worker n'a pas été remplacé.");
      }
      writeFileSync(cheminServiceWorker, personnalise);
    },
  };
}

/** Extensions utiles hors connexion (le shell HTML et son code, pas les images décoratives). */
const EXTENSIONS_PRECACHE = [".js", ".mjs", ".css", ".wasm", ".json", ".html", ".webmanifest"];

/**
 * Écrit `dist/precache-manifest.json` après le build. Le service worker le lit
 * à l'installation pour mettre en cache TOUS les bundles, y compris les
 * morceaux chargés à la demande (lecteur QR, etc.). Sans ce manifeste, un
 * premier démarrage hors connexion tomberait sur une page blanche : les noms
 * des bundles sont hachés et ne peuvent pas être écrits en dur dans `sw.js`.
 */
function manifestePrecache(): Plugin {
  let dossier = "";
  return {
    name: "rhcl-manifeste-precache",
    apply: "build",
    configResolved(configuration) {
      dossier = resolve(configuration.root, configuration.build.outDir);
    },
    closeBundle() {
      const fichiers: string[] = [];
      const parcourir = (repertoire: string) => {
        for (const entree of readdirSync(repertoire, { withFileTypes: true })) {
          const chemin = join(repertoire, entree.name);
          if (entree.isDirectory()) {
            parcourir(chemin);
            continue;
          }
          if (entree.name === "precache-manifest.json") continue;
          if (!EXTENSIONS_PRECACHE.some(extension => entree.name.endsWith(extension))) continue;
          fichiers.push(`/${relative(dossier, chemin).split("\\").join("/")}`);
        }
      };
      parcourir(dossier);
      fichiers.sort();
      writeFileSync(join(dossier, "precache-manifest.json"), `${JSON.stringify(fichiers, null, 2)}\n`);
      console.log(`[rhcl] precache-manifest.json : ${fichiers.length} fichier(s).`);
    },
  };
}

export default defineConfig({
  define: {
    __VERSION_APP__: JSON.stringify(VERSION_APP),
    __DATE_BUILD__: JSON.stringify(DATE_BUILD),
  },
  // En-têtes requis par SQLite WASM + OPFS SAHPool (SharedArrayBuffer).
  server: {
    headers: EN_TETES_OPFS,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
  preview: {
    headers: EN_TETES_OPFS,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
  plugins: [
    sansRevalidation(),
    fichierVersion(),
    manifestePrecache(),
    react(),
    svgr({
      svgrOptions: {
        icon: true,
        // This will transform your SVG to a React component
        exportType: "named",
        namedExport: "ReactComponent",
      },
    }),
  ],
});
