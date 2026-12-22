// Build the search index (PLAN.md §6) from a snapshot, for every dataset in
// the registry. File layout: src/search/format.ts.
//
// CLI: node pipeline/build-index.ts [--data-dir <snapshot>] [--out data/index]
//
// Prints a JSON report on stdout (file sizes raw and gzipped, counts, build
// time); progress goes to stderr.

import { createHash } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import anyAscii from "any-ascii";
import MiniSearch from "minisearch";
import {
  exportTranslitGroup,
  identifierLookupKeys,
  normalizeText,
  punctuationVariants,
  type ToAscii,
  TRANSLIT_GROUPS,
  transliterate,
} from "../src/lib/normalize.ts";
import { ENTITY_KINDS, type Entity, NAME_TYPES, type Name } from "../src/lib/schema.ts";
import {
  COMMON_MIN_DF,
  type DatasetInfo,
  type EntityRow,
  type IdRow,
  type IdsFile,
  INDEX_FORMAT,
  type IndexDoc,
  type IndexFileInfo,
  type Manifest,
  MINISEARCH_OPTIONS,
  type NameRow,
  type PlaceRow,
  type PlacesFile,
  type SummaryFile,
} from "../src/search/format.ts";
import { adapters } from "./datasets/registry.ts";
import { writeFileAtomic } from "./lib/files.ts";
import { DATA_DIR, resolveSnapshotDir } from "./paths.ts";
import { readEntities, readMeta } from "./snapshot.ts";

export const INDEX_DIR = join(DATA_DIR, "index");

export interface DatasetInput {
  info: DatasetInfo;
  entities: readonly Entity[];
}

/** The index files as parsed objects, before serialization. */
export interface IndexData {
  summary: SummaryFile;
  /** MiniSearch.toJSON() of the names index. */
  names: unknown;
  ids: IdsFile;
  places: PlacesFile;
  translit: Record<string, Record<string, string>>;
}

export interface IndexStats {
  entities: number;
  nameRows: number;
  transliteratedNames: number;
  nameTerms: number;
  idKeys: number;
  placeRows: number;
  commonWords: number;
}

const NAME_TYPE_ORDER: Record<Name["type"], number> = { primary: 0, aka: 1, fka: 2, nka: 3 };

/** Strongest names first: not weak, then primary > a.k.a. > f.k.a. > n.k.a. */
const byStrength = (a: Name, b: Name) =>
  Number(a.weak) - Number(b.weak) || NAME_TYPE_ORDER[a.type] - NAME_TYPE_ORDER[b.type];

/** Word → number of docs it appears in, for words in at least COMMON_MIN_DF docs. */
function commonWords(docs: readonly IndexDoc[]): Record<string, number> {
  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const t of new Set(doc.t.split(" "))) if (t) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return Object.fromEntries(
    [...df].filter(([, n]) => n >= COMMON_MIN_DF).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

const unique = (words: Iterable<string>) => [...new Set([...words].filter(Boolean))].join(" ");

/** Words this short are joined to the next one in the index (see joinedPairs). */
const MAX_JOINED_PARTICLE = 3;

/**
 * A short word joined to the word after it ("al qaida" → "alqaida",
 * "abu bakr" → "abubakr", "bin laden" → "binladen"), so a query that writes a
 * name as one word still finds it. Only short first words: particles are
 * where spelling varies, and joining every pair would grow the names index
 * by half.
 */
export function joinedPairs(text: string): string[] {
  const words = text.split(" ");
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const first = words[i - 1] as string;
    if (first.length <= MAX_JOINED_PARTICLE) out.push(`${first}${words[i]}`);
  }
  return out;
}

export function buildIndexData(
  datasets: readonly DatasetInput[],
  toAscii: ToAscii = anyAscii,
): { data: IndexData; stats: IndexStats } {
  const programs = [
    ...new Set(datasets.flatMap((d) => d.entities.flatMap((e) => e.programs))),
  ].sort();
  const programIndex = new Map(programs.map((p, i) => [p, i]));
  const kinds = [...ENTITY_KINDS];
  const nameTypes = [...NAME_TYPES];

  const entities: EntityRow[] = [];
  const names: NameRow[] = [];
  const nameDocs: IndexDoc[] = [];
  const idTypes: string[] = [];
  const idTypeIndex = new Map<string, number>();
  const ids: Record<string, IdRow[]> = {};
  const places: PlaceRow[] = [];
  const placeDocs: IndexDoc[] = [];
  let transliteratedNames = 0;

  datasets.forEach((dataset, ds) => {
    for (const e of dataset.entities) {
      const ei = entities.length;
      entities.push([
        ds,
        e.sourceId,
        e.name,
        kinds.indexOf(e.kind),
        e.programs.map((p) => programIndex.get(p) ?? -1),
        e.countries.join(" "),
        e.listedOn ?? "",
      ]);

      // Names: one doc per distinct normalized name. A non-Latin name also
      // carries its transliteration, unless that is already one of the
      // entity's Latin names.
      const seen = new Set<string>();
      const latin = new Set(
        e.names.filter((n) => (n.script ?? "Latn") === "Latn").map((n) => normalizeText(n.full)),
      );
      for (const name of [...e.names].sort(byStrength)) {
        const text = normalizeText(name.full);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        let translit = "";
        if ((name.script ?? "Latn") !== "Latn") {
          translit = transliterate(text, toAscii);
          if (latin.has(translit)) translit = "";
          if (translit) transliteratedNames++;
        }
        const id = names.length;
        names.push([ei, nameTypes.indexOf(name.type), name.weak ? 1 : 0, name.full, translit]);
        nameDocs.push({
          id,
          t: unique([
            ...text.split(" "),
            ...joinedPairs(text),
            ...punctuationVariants(name.full),
            ...translit.split(" "),
          ]),
        });
      }

      // Identifiers: exact lookup on the normalized number.
      for (const identifier of e.identifiers) {
        let type = idTypeIndex.get(identifier.type);
        if (type === undefined) {
          type = idTypes.push(identifier.type) - 1;
          idTypeIndex.set(identifier.type, type);
        }
        for (const key of identifierLookupKeys(identifier.number)) {
          ids[key] ??= [];
          const list = ids[key];
          if (
            !list.some(([entity, t, n]) => entity === ei && t === type && n === identifier.number)
          ) {
            list.push([ei, type, identifier.number]);
          }
        }
      }

      // Addresses (with their other-script versions) and remarks.
      const addPlace = (field: 0 | 1, text: string, extra: string[] = []) => {
        const words = unique(
          [text, ...extra].flatMap((t) => {
            const n = normalizeText(t);
            return [
              ...n.split(" "),
              ...punctuationVariants(t),
              ...transliterate(n, toAscii).split(" "),
            ];
          }),
        );
        if (!words) return;
        placeDocs.push({ id: places.length, t: words });
        places.push([ei, field, text]);
      };
      for (const a of e.addresses) addPlace(0, a.full, a.translations);
      if (e.remarks) addPlace(1, e.remarks);
    }
  });

  const namesIndex = new MiniSearch<IndexDoc>(MINISEARCH_OPTIONS);
  namesIndex.addAll(nameDocs);
  const placesIndex = new MiniSearch<IndexDoc>(MINISEARCH_OPTIONS);
  placesIndex.addAll(placeDocs);

  const summary: SummaryFile = {
    format: INDEX_FORMAT,
    datasets: datasets.map((d) => d.info),
    kinds,
    nameTypes,
    programs,
    entities,
    names,
    common: commonWords(nameDocs),
  };
  const translit = Object.fromEntries(
    Object.entries(TRANSLIT_GROUPS).map(([group, blocks]) => [
      group,
      exportTranslitGroup(blocks, toAscii),
    ]),
  );

  return {
    data: {
      summary,
      names: namesIndex.toJSON(),
      ids: { format: INDEX_FORMAT, types: idTypes, ids },
      places: {
        format: INDEX_FORMAT,
        rows: places,
        common: commonWords(placeDocs),
        index: placesIndex.toJSON(),
      },
      translit,
    },
    stats: {
      entities: entities.length,
      nameRows: names.length,
      transliteratedNames,
      nameTerms: namesIndex.termCount,
      idKeys: Object.keys(ids).length,
      placeRows: places.length,
      commonWords: Object.keys(summary.common).length,
    },
  };
}

// ── Writing ───────────────────────────────────────────────────────────────

export interface WrittenFile extends IndexFileInfo {
  tier: "1" | "2" | "on demand";
}

/** Serialize the index into `outDir` under content-hashed names, plus manifest.json. */
export async function writeIndex(
  data: IndexData,
  outDir: string,
  generatedAt: string,
): Promise<{ manifest: Manifest; files: WrittenFile[] }> {
  // Start clean, so files from older builds (other hashes) do not linger.
  await mkdir(outDir, { recursive: true });
  for (const f of await readdir(outDir)) {
    if (f.endsWith(".json")) await rm(join(outDir, f));
  }
  const files: WrittenFile[] = [];
  const write = async (stem: string, value: unknown, tier: WrittenFile["tier"]) => {
    const json = JSON.stringify(value);
    const hash = createHash("sha256").update(json).digest("hex").slice(0, 10);
    const path = `${stem}.${hash}.json`;
    await writeFileAtomic(join(outDir, path), json);
    const info = { path, bytes: Buffer.byteLength(json), gzipBytes: gzipSync(json).length };
    files.push({ ...info, tier });
    return info;
  };

  const manifest: Manifest = {
    format: INDEX_FORMAT,
    generatedAt,
    datasets: data.summary.datasets,
    entityCount: data.summary.entities.length,
    tier1: {
      summary: await write("summary", data.summary, "1"),
      names: await write("names", data.names, "1"),
    },
    tier2: {
      ids: await write("ids", data.ids, "2"),
      places: await write("places", data.places, "2"),
    },
    translit: {},
  };
  for (const [group, table] of Object.entries(data.translit)) {
    manifest.translit[group] = await write(`translit-${group}`, table, "on demand");
  }
  await writeFileAtomic(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, files };
}

/** Read every registered dataset that has a snapshot in `snapshotDir`. */
export async function readDatasets(snapshotDir: string): Promise<DatasetInput[]> {
  const out: DatasetInput[] = [];
  for (const adapter of adapters) {
    const meta = await readMeta(snapshotDir, adapter.id);
    const entities = await readEntities(snapshotDir, adapter.id);
    if (!meta || !entities) {
      console.error(`${adapter.id}: no snapshot in ${snapshotDir}, skipped`);
      continue;
    }
    out.push({
      info: { id: adapter.id, title: adapter.title, dataAsOf: meta.dataAsOf, sha256: meta.sha256 },
      entities,
    });
  }
  if (out.length === 0) {
    throw new Error(
      `no dataset snapshots in ${snapshotDir} (run pnpm data:fixture or data:refresh)`,
    );
  }
  return out;
}

async function main() {
  const { values } = parseArgs({
    options: { "data-dir": { type: "string" }, out: { type: "string" } },
  });
  const snapshotDir = resolve(values["data-dir"] ?? resolveSnapshotDir());
  const outDir = resolve(values.out ?? INDEX_DIR);

  const t0 = performance.now();
  const datasets = await readDatasets(snapshotDir);
  const t1 = performance.now();
  const { data, stats } = buildIndexData(datasets);
  const t2 = performance.now();
  const { files } = await writeIndex(data, outDir, new Date().toISOString());
  const t3 = performance.now();

  const sum = (tier: WrittenFile["tier"]) => {
    const fs = files.filter((f) => f.tier === tier);
    return {
      bytes: fs.reduce((n, f) => n + f.bytes, 0),
      gzipBytes: fs.reduce((n, f) => n + f.gzipBytes, 0),
    };
  };
  const mb = (n: number) => (n / 1e6).toFixed(2);
  console.error(`index: ${snapshotDir} → ${outDir}`);
  for (const f of files) {
    console.error(
      `  tier ${f.tier.padEnd(9)} ${f.path.padEnd(42)} ${mb(f.bytes).padStart(6)} MB  gzip ${mb(f.gzipBytes).padStart(5)} MB`,
    );
  }
  for (const tier of ["1", "2"] as const) {
    const t = sum(tier);
    console.error(`  tier ${tier} total: ${mb(t.bytes)} MB, gzip ${mb(t.gzipBytes)} MB`);
  }
  const report = {
    snapshotDir,
    outDir,
    datasets: datasets.map((d) => ({ ...d.info, entities: d.entities.length })),
    stats,
    files,
    tiers: { "1": sum("1"), "2": sum("2") },
    seconds: {
      read: +((t1 - t0) / 1000).toFixed(2),
      build: +((t2 - t1) / 1000).toFixed(2),
      write: +((t3 - t2) / 1000).toFixed(2),
      total: +((t3 - t0) / 1000).toFixed(2),
    },
  };
  console.log(JSON.stringify(report, null, 2));
}

if (import.meta.main) await main();
