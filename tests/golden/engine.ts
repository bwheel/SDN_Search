// SearchEngine instances for the golden tests and tools, loaded the way the
// worker loads them in the browser (from JSON text), minus fetch.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndexData, type IndexData, readDatasets } from "../../pipeline/build-index.ts";
import { SearchEngine } from "../../src/search/engine.ts";
import type { IdsFile, Manifest, PlacesFile, SummaryFile } from "../../src/search/format.ts";

/** Load index data into an engine through JSON text, as the browser receives it. */
export function engineFromData(data: IndexData): SearchEngine {
  const roundTrip = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T;
  const engine = new SearchEngine();
  engine.loadTier1(roundTrip<SummaryFile>(data.summary), JSON.stringify(data.names));
  engine.loadTier2(roundTrip<IdsFile>(data.ids), roundTrip<PlacesFile>(data.places));
  for (const [group, table] of Object.entries(data.translit)) {
    engine.addTranslit(group, roundTrip(table));
  }
  return engine;
}

/** Build the index from a snapshot in memory and load it. */
export async function engineFromSnapshot(snapshotDir: string): Promise<SearchEngine> {
  const { data } = buildIndexData(await readDatasets(snapshotDir));
  return engineFromData(data);
}

/** Load an index written by pnpm index:build. */
export function engineFromIndexDir(indexDir: string): SearchEngine {
  const read = (path: string) => readFileSync(join(indexDir, path), "utf8");
  const manifest = JSON.parse(read("manifest.json")) as Manifest;
  const engine = new SearchEngine();
  engine.loadTier1(
    JSON.parse(read(manifest.tier1.summary.path)) as SummaryFile,
    read(manifest.tier1.names.path),
  );
  engine.loadTier2(
    JSON.parse(read(manifest.tier2.ids.path)) as IdsFile,
    JSON.parse(read(manifest.tier2.places.path)) as PlacesFile,
  );
  for (const [group, file] of Object.entries(manifest.translit)) {
    engine.addTranslit(group, JSON.parse(read(file.path)));
  }
  return engine;
}
