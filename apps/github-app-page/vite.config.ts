import { resolve } from "node:path";
import { defaultClientConditions, defineConfig } from "vite";

const root = resolve(import.meta.dirname, "../..");

// The page on GitHub Pages: built from the library's TypeScript source, as
// the repository's other apps are, under the site's path.
export default defineConfig({
  base: "/ImmersiveMapWeb/",
  build: { target: "esnext" },
  resolve: { conditions: ["immersive-map-source", ...defaultClientConditions] },
  worker: { format: "es" },
  server: { fs: { allow: [root] } },
});
