// Astro integration: serves the search index (pnpm index:build) at
// /search/ (PLAN.md §15.7.1). The build copies the manifest and the files it
// names; `astro dev` serves them straight from the index folder.

import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import { getSearchIndex } from "../lib/search-index.ts";

/** Where the index is served, relative to the site's base path. */
export const SEARCH_INDEX_PATH = "search/";

export default function searchIndex(): AstroIntegration {
  let base = "/";
  return {
    name: "sss-search-index",
    hooks: {
      "astro:config:done": ({ config }) => {
        base = config.base.endsWith("/") ? config.base : `${config.base}/`;
      },
      "astro:server:setup": ({ server }) => {
        const prefix = `${base}${SEARCH_INDEX_PATH}`;
        server.middlewares.use(async (req, res, next) => {
          const path = req.url?.split(/[?#]/)[0] ?? "";
          if (!path.startsWith(prefix)) return next();
          const index = await getSearchIndex();
          const file = path.slice(prefix.length);
          if (!index.files.includes(file)) return next();
          res.setHeader("content-type", "application/json");
          res.end(await readFile(join(index.dir, file)));
        });
      },
      "astro:build:done": async ({ dir, logger }) => {
        const index = await getSearchIndex();
        const out = join(fileURLToPath(dir), SEARCH_INDEX_PATH);
        await mkdir(out, { recursive: true });
        for (const file of index.files) await copyFile(join(index.dir, file), join(out, file));
        logger.info(
          `copied the search index (${index.files.length} files) to ${SEARCH_INDEX_PATH}`,
        );
      },
    },
  };
}
