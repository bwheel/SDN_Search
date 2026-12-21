// Build-time access to the search index (PLAN.md §6, §15.7.1): its manifest,
// which the search page embeds, the files the build serves at /search/, and
// the filter options (types, programs, countries) the page lists. Only runs
// in Node (page frontmatter and integrations), never in the browser.
//
// The index comes from $SSS_INDEX_DIR, else data/index, written by
// `pnpm index:build` from the same snapshot as the rest of the site. The build
// fails if it is missing or was built from another snapshot.

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { INDEX_FORMAT, type Manifest, type SummaryFile } from "../search/format.ts";
import { KIND_LABELS } from "../search/ui/labels.ts";
import { countryName } from "./countries.ts";
import type { EntityKind } from "./schema.ts";
import { getDatasets } from "./site-data.ts";

export interface FilterOption {
  value: string;
  label: string;
}

export interface SearchIndexInfo {
  /** Where the index files are on disk. */
  dir: string;
  manifest: Manifest;
  /** Every file the page may fetch, relative to the manifest (manifest.json included). */
  files: string[];
  filters: {
    kinds: { value: EntityKind; label: string }[];
    programs: FilterOption[];
    countries: FilterOption[];
  };
}

export const indexRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  resolve(env.SSS_INDEX_DIR ?? join("data", "index"));

let cached: Promise<SearchIndexInfo> | undefined;

/** The search index for this build. Fails the build if it is missing or stale. */
export function getSearchIndex(): Promise<SearchIndexInfo> {
  cached ??= loadSearchIndex();
  return cached;
}

async function loadSearchIndex(): Promise<SearchIndexInfo> {
  const dir = indexRoot();
  let manifest: Manifest;
  try {
    manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  } catch {
    throw new Error(`no search index in ${dir}. Run \`pnpm index:build\` first.`);
  }
  if (manifest.format !== INDEX_FORMAT) {
    throw new Error(
      `the search index in ${dir} has format ${manifest.format}, expected ${INDEX_FORMAT}. Run \`pnpm index:build\` again.`,
    );
  }
  for (const dataset of await getDatasets()) {
    const built = manifest.datasets.find((d) => d.id === dataset.id);
    if (
      !built ||
      built.dataAsOf !== dataset.meta.dataAsOf ||
      (built.sha256 && built.sha256 !== dataset.meta.sha256)
    ) {
      throw new Error(
        `${dataset.id}: the search index in ${dir} (${built ? `data as of ${built.dataAsOf}` : "missing"}) was not built from the snapshot the site uses (data as of ${dataset.meta.dataAsOf}). Run \`pnpm index:build\` again.`,
      );
    }
  }

  const summary: SummaryFile = JSON.parse(
    await readFile(join(dir, manifest.tier1.summary.path), "utf8"),
  );
  const used = {
    kinds: new Set<number>(),
    programs: new Set<number>(),
    countries: new Set<string>(),
  };
  for (const [, , , kind, programs, countries] of summary.entities) {
    used.kinds.add(kind);
    for (const p of programs) used.programs.add(p);
    for (const c of countries.split(" ")) if (c) used.countries.add(c);
  }
  const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, "en");

  return {
    dir,
    manifest,
    files: [
      "manifest.json",
      ...[manifest.tier1, manifest.tier2, manifest.translit].flatMap((group) =>
        Object.values(group).map((f) => f.path),
      ),
    ],
    filters: {
      kinds: summary.kinds
        .filter((_, i) => used.kinds.has(i))
        .map((kind) => ({ value: kind, label: KIND_LABELS[kind] })),
      programs: [...used.programs]
        .map((i) => summary.programs[i] ?? "")
        .filter(Boolean)
        .map((p) => ({ value: p, label: p }))
        .sort(byLabel),
      countries: [...used.countries]
        .map((c) => ({ value: c, label: countryName(c) }))
        .sort(byLabel),
    },
  };
}
