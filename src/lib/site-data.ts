// Build-time data for the site pages: per enabled dataset, its snapshot meta
// and the downloads built from it. Only runs in Node (page frontmatter and
// integrations), never in the browser.
//
// The snapshot comes from resolveSnapshotDir() ($SSS_DATA_DIR, else data/live,
// else data/fixture). The downloads come from $SSS_EXPORTS_DIR, else
// data/exports, written by `pnpm data:export` from the same snapshot.
//
// Paths are relative to the working directory (the repo root, where Astro
// runs): Vite bundles this code into dist/.prerender/, so the pipeline's
// import.meta.url-based paths would point there instead.

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { adapters } from "../../pipeline/datasets/registry.ts";
import type { DatasetAdapter } from "../../pipeline/datasets/types.ts";
import type { exportMeta } from "../../pipeline/exports.ts";
import { resolveSnapshotDir } from "../../pipeline/paths.ts";
import { readMeta } from "../../pipeline/snapshot.ts";
import type { SourceMeta } from "./schema.ts";

export type ExportMeta = ReturnType<typeof exportMeta>;

export interface DatasetInfo {
  id: string;
  title: string;
  /** Short label for the footer and lists, e.g. "OFAC SDN". */
  shortTitle: string;
  publisher: DatasetAdapter["publisher"];
  license: DatasetAdapter["license"];
  sourceUrl: string;
  /** The publisher's own page for one entry, and what that site is called. */
  officialRecordUrl: (sourceId: string) => string;
  officialRecordName: string;
  meta: SourceMeta;
  /** The downloads (meta.json of the export) and where they are on disk. */
  exports: ExportMeta;
  exportsDir: string;
}

const SHORT_TITLES: Record<string, string> = { "ofac-sdn": "OFAC SDN" };

const dataDir = (): string => resolve("data");

export const exportsRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  resolve(env.SSS_EXPORTS_DIR ?? join(dataDir(), "exports"));

/** The snapshot the site is built from: $SSS_DATA_DIR, else data/live, else data/fixture. */
export const snapshotRoot = (): string => resolve(resolveSnapshotDir(process.env, dataDir()));

let cached: Promise<DatasetInfo[]> | undefined;

/** Every enabled dataset, in registry order. Fails the build on missing or stale data. */
export function getDatasets(): Promise<DatasetInfo[]> {
  cached ??= loadDatasets();
  return cached;
}

async function loadDatasets(): Promise<DatasetInfo[]> {
  const snapshotDir = snapshotRoot();
  const root = exportsRoot();
  return Promise.all(
    adapters.map(async (adapter): Promise<DatasetInfo> => {
      const meta = await readMeta(snapshotDir, adapter.id);
      if (!meta) {
        throw new Error(
          `${adapter.id}: no snapshot in ${snapshotDir}. Run \`pnpm data:fixture\` (or \`pnpm data:refresh\`) first.`,
        );
      }
      const exportsDir = join(root, adapter.id);
      let exports: ExportMeta;
      try {
        exports = JSON.parse(await readFile(join(exportsDir, "meta.json"), "utf8"));
      } catch {
        throw new Error(
          `${adapter.id}: no downloads in ${exportsDir}. Run \`pnpm data:export\` first.`,
        );
      }
      if (exports.sourceSha256 !== meta.sha256 || exports.dataAsOf !== meta.dataAsOf) {
        throw new Error(
          `${adapter.id}: the downloads in ${exportsDir} (data as of ${exports.dataAsOf}) were not built from the snapshot in ${snapshotDir} (data as of ${meta.dataAsOf}). Run \`pnpm data:export\` again.`,
        );
      }
      return {
        id: adapter.id,
        title: adapter.title,
        shortTitle: SHORT_TITLES[adapter.id] ?? adapter.title,
        publisher: adapter.publisher,
        license: adapter.license,
        sourceUrl: adapter.sourceUrl,
        officialRecordUrl: (sourceId) => adapter.officialRecordUrl(sourceId),
        officialRecordName: adapter.officialRecordName ?? adapter.publisher.name,
        meta,
        exports,
        exportsDir,
      };
    }),
  );
}
