// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://bwheel.github.io",
  base: "/SDN_Search",
  trailingSlash: "always",
  // TEMPORARY (Phase 0–6): the legacy static app still lives in `public/` until
  // Phase 7 removes it. Pointing Astro elsewhere keeps the old index.html and
  // sql-wasm files out of the new build. In Phase 7, move this folder's
  // contents into `public/` and delete this option.
  publicDir: "./site-public",
});
