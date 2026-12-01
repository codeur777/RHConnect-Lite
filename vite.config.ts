import { readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";

// https://vite.dev/config/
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
