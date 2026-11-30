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
