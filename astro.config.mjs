// @ts-check
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";
import downloads from "./src/integrations/downloads.ts";
import searchIndex from "./src/integrations/search-index.ts";
import { isEntityUrl, sitemapFilter, tombstonePaths } from "./src/lib/sitemap.ts";

const base = "/SDN_Search";
// Tombstones are noindex (PLAN.md §2), so the sitemap leaves them out.
const tombstones = await tombstonePaths(base);

export default defineConfig({
  site: "https://bwheel.github.io",
  base,
  trailingSlash: "always",
  // TEMPORARY (Phase 0–6): the legacy static app still lives in `public/` until
  // Phase 7 removes it. Pointing Astro elsewhere keeps the old index.html and
  // sql-wasm files out of the new build. In Phase 7, move this folder's
  // contents into `public/` and delete this option.
  publicDir: "./site-public",
  integrations: [
    // sitemap-index.xml → sitemap-pages-0.xml (site and change pages) and
    // sitemap-entities-0.xml (live entity pages). Pages marked noindex (404,
    // tombstones) are filtered out here too.
    sitemap({
      filter: sitemapFilter(tombstones),
      chunks: { entities: (item) => (isEntityUrl(item.url) ? item : undefined) },
    }),
    downloads(),
    // The search index, at /search/ (pnpm index:build first).
    searchIndex(),
  ],
});
