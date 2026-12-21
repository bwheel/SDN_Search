// @ts-check
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";
import downloads from "./src/integrations/downloads.ts";
import searchIndex from "./src/integrations/search-index.ts";

export default defineConfig({
  site: "https://bwheel.github.io",
  base: "/SDN_Search",
  trailingSlash: "always",
  // TEMPORARY (Phase 0–6): the legacy static app still lives in `public/` until
  // Phase 7 removes it. Pointing Astro elsewhere keeps the old index.html and
  // sql-wasm files out of the new build. In Phase 7, move this folder's
  // contents into `public/` and delete this option.
  publicDir: "./site-public",
  integrations: [
    // sitemap-index.xml: site pages now, live entity pages from Phase 5.
    // Pages marked noindex (404, tombstones) must be filtered out here too.
    sitemap({ filter: (page) => !/\/404\/?$/.test(page) }),
    downloads(),
    // The search index, at /search/ (pnpm index:build first).
    searchIndex(),
  ],
});
