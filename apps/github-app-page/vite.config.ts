import { resolve } from "node:path";
import { defaultClientConditions, defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";

const root = resolve(import.meta.dirname, "../..");
const base = "/ImmersiveMapWeb/";

/**
 * The files the map asks for as it starts, named in the page so the browser
 * fetches them beside the script and not after it has run: one round trip to
 * the server less before the first frame. What the first frame waits for (the
 * frame's Wasm module) is preloaded, with the small files the map reads at
 * once. The tile workers' script and Wasm module are prefetched into the HTTP
 * cache, which is where a worker's own requests find them.
 */
function preloadMapStart(): Plugin {
  const preloaded = [/^assets\/frame_wasm_bg-.*\.wasm$/, /^assets\/atlas(_thin)?-.*\.json$/, /^assets\/pin_sdf-.*\.png$/];
  const prefetched = [/^assets\/tile-worker-.*\.js$/, /^assets\/worker_wasm_bg-.*\.wasm$/];
  return {
    name: "preload-map-start",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const files = Object.keys(context.bundle ?? {}).sort();
        const tags = (patterns: RegExp[], attrs: (file: string) => Record<string, string | boolean>): HtmlTagDescriptor[] =>
          files.filter((file) => patterns.some((pattern) => pattern.test(file))).map((file) => ({ tag: "link", attrs: { ...attrs(file), href: base + file }, injectTo: "head" }));
        return [
          // `crossorigin` makes the preload the request `fetch` makes: the two are one.
          ...tags(preloaded, (file) => ({ rel: "preload", as: "fetch", crossorigin: true, ...(file.endsWith(".wasm") ? { type: "application/wasm" } : {}) })),
          ...tags(prefetched, () => ({ rel: "prefetch" })),
        ];
      },
    },
  };
}

// The page on GitHub Pages: built from the library's TypeScript source, as
// the repository's other apps are, under the site's path.
export default defineConfig({
  base,
  build: { target: "esnext" },
  resolve: { conditions: ["immersive-map-source", ...defaultClientConditions] },
  worker: { format: "es" },
  server: { fs: { allow: [root] } },
  plugins: [preloadMapStart()],
});
