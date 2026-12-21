// Astro integration: copies each dataset's downloads (pnpm data:export) into
// the build at /data/<dataset>/, next to that dataset's Data page.

import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import { getDatasets } from "../lib/site-data.ts";

export default function downloads(): AstroIntegration {
  return {
    name: "sss-downloads",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        for (const dataset of await getDatasets()) {
          const out = join(fileURLToPath(dir), "data", dataset.id);
          await mkdir(out, { recursive: true });
          const files = [...dataset.exports.files.map((f) => f.file), "meta.json"];
          for (const file of new Set(files)) {
            await copyFile(join(dataset.exportsDir, file), join(out, file));
          }
          logger.info(`${dataset.id}: copied ${files.length} downloads to data/${dataset.id}/`);
        }
      },
    },
  };
}
