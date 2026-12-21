// Sitemap rules (PLAN.md §2, §7.1), used by astro.config.mjs: tombstones are
// noindex, so their URLs are left out; entity pages get their own sitemap
// chunk. Runs when the config loads, before Astro's env exists, so it reads
// the snapshot directly and never imports url.ts.

import { resolve } from "node:path";
import { adapters } from "../../pipeline/datasets/registry.ts";
import { resolveSnapshotDir } from "../../pipeline/paths.ts";
import { readTombstones } from "../../pipeline/snapshot.ts";
import { entityPath } from "../search/ui/csv.ts";

/** URL paths of every tombstone, e.g. "/SDN_Search/entity/ofac-sdn/1010/". Empty without a snapshot. */
export async function tombstonePaths(base: string): Promise<Set<string>> {
  const root = resolve(resolveSnapshotDir(process.env, resolve("data")));
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const out = new Set<string>();
  for (const adapter of adapters) {
    for (const t of await readTombstones(root, adapter.id)) {
      const sourceId = t.id.slice(t.id.indexOf(":") + 1);
      out.add(prefix + entityPath(adapter.id, sourceId));
    }
  }
  return out;
}

/** The sitemap filter: no 404 page, no tombstones. */
export const sitemapFilter =
  (tombstones: ReadonlySet<string>) =>
  (page: string): boolean => {
    const path = new URL(page).pathname;
    return !/\/404\/?$/.test(path) && !tombstones.has(path);
  };

/** Sitemap chunk for entity pages; everything else goes to the "pages" chunk. */
export const isEntityUrl = (page: string): boolean => /\/entity\//.test(new URL(page).pathname);
