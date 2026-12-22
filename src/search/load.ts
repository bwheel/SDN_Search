// Fetching the index files into a SearchEngine (PLAN.md §6, tiered loading).
// Used by the worker, and by the benchmark on the main thread (DevTools CPU
// throttling does not reach workers, so mobile timings are taken there).

import type { SearchEngine } from "./engine.ts";
import {
  type IdsFile,
  INDEX_FORMAT,
  type IndexFileInfo,
  type Manifest,
  type PlacesFile,
  type SummaryFile,
} from "./format.ts";

export interface LoadTimings {
  /** Fetching and reading the bodies. */
  downloadMs: number;
  /** JSON.parse and MiniSearch.loadJSON. */
  loadMs: number;
  /** Bytes as served (before HTTP compression is undone). */
  bytes: number;
}

const url = (base: URL, file: IndexFileInfo) => new URL(file.path, base);

async function fetchOk(target: URL): Promise<Response> {
  const res = await fetch(target);
  if (!res.ok) throw new Error(`${target.pathname}: HTTP ${res.status}`);
  return res;
}

export async function fetchManifest(manifestUrl: URL): Promise<Manifest> {
  const manifest = (await (await fetchOk(manifestUrl)).json()) as Manifest;
  if (manifest.format !== INDEX_FORMAT) {
    throw new Error(`search index format ${manifest.format}, expected ${INDEX_FORMAT}`);
  }
  return manifest;
}

const now = () => performance.now();

/**
 * A response body as text. With `onBytes`, the body is read as a stream and
 * each chunk's size reported (bytes after HTTP decompression, so they add up
 * to the manifest's `bytes`).
 */
async function readText(res: Response, onBytes?: (n: number) => void): Promise<string> {
  if (!onBytes || !res.body) return res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onBytes(value.byteLength);
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join("");
}

/** Download progress: bytes received so far, of `total`. */
export type OnProgress = (loaded: number, total: number) => void;

/** Tier 1: the summary store and the names index. */
export async function loadTier1(
  engine: SearchEngine,
  manifest: Manifest,
  base: URL,
  onProgress?: OnProgress,
): Promise<LoadTimings> {
  const t0 = now();
  const total = manifest.tier1.summary.bytes + manifest.tier1.names.bytes;
  let loaded = 0;
  const onBytes = onProgress
    ? (n: number) => {
        loaded += n;
        onProgress(Math.min(loaded, total), total);
      }
    : undefined;
  const [summaryText, namesText] = await Promise.all([
    fetchOk(url(base, manifest.tier1.summary)).then((r) => readText(r, onBytes)),
    fetchOk(url(base, manifest.tier1.names)).then((r) => readText(r, onBytes)),
  ]);
  const t1 = now();
  engine.loadTier1(JSON.parse(summaryText) as SummaryFile, namesText);
  return {
    downloadMs: t1 - t0,
    loadMs: now() - t1,
    bytes: manifest.tier1.summary.bytes + manifest.tier1.names.bytes,
  };
}

/** Tier 2: identifiers, addresses and remarks. */
export async function loadTier2(
  engine: SearchEngine,
  manifest: Manifest,
  base: URL,
): Promise<LoadTimings> {
  const t0 = now();
  const [idsText, placesText] = await Promise.all([
    fetchOk(url(base, manifest.tier2.ids)).then((r) => r.text()),
    fetchOk(url(base, manifest.tier2.places)).then((r) => r.text()),
  ]);
  const t1 = now();
  engine.loadTier2(JSON.parse(idsText) as IdsFile, JSON.parse(placesText) as PlacesFile);
  return {
    downloadMs: t1 - t0,
    loadMs: now() - t1,
    bytes: manifest.tier2.ids.bytes + manifest.tier2.places.bytes,
  };
}

/**
 * Load the transliteration groups a query needs (only for non-Latin queries).
 * A group that fails to load is skipped: the search still runs on the
 * native-script text.
 */
export async function loadTranslit(
  engine: SearchEngine,
  manifest: Manifest,
  base: URL,
  query: string,
  inFlight: Map<string, Promise<void>>,
): Promise<void> {
  await Promise.all(
    engine.missingTranslit(query).map((group) => {
      const file = manifest.translit[group];
      if (!file) return Promise.resolve();
      let p = inFlight.get(group);
      if (!p) {
        p = fetchOk(url(base, file))
          .then((r) => r.json())
          .then(
            (table) => engine.addTranslit(group, table),
            () => {
              inFlight.delete(group); // try again with the next query
            },
          );
        inFlight.set(group, p);
      }
      return p;
    }),
  );
}
