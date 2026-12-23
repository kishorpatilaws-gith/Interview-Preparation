import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Entries follow electron-vite's defaults (src/main/index.ts, src/preload/index.ts), plus a second page for the
// snip overlay next to the panel's index.html.
//
// Everything is bundled except `dependencies`, which the installer carries in node_modules: uiohook-napi (native),
// katex (the PDF loads its stylesheet and fonts as files) and electron-updater.
export default defineConfig({
  main: {
    // Set when building an installer (npm run dist): IA_SERVER_URL is the server the app signs in to, and
    // IA_TEST_BUILD=1 lets the installed app run --autorun. At run time, IA_SERVER_URL in the environment still wins.
    define: {
      __SERVER_URL__: JSON.stringify(process.env.IA_SERVER_URL || "http://localhost:8787"),
      __TEST_BUILD__: JSON.stringify(process.env.IA_TEST_BUILD === "1"),
    },
  },
  preload: {},
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/renderer/index.html"),
          snip: resolve("src/renderer/snip.html"),
        },
      },
    },
  },
});
