// Downloads per dataset (PLAN.md §5.5), built from a snapshot at build time:
//   entities.json  full nested entities
//   entities.csv, names.csv, addresses.csv, identifiers.csv, facts.csv,
//   relationships.csv
//   meta.json      source, license, data date and the file list
//
// CLI: node pipeline/exports.ts [--data-dir <snapshot>] [--out data/exports]
//        [--dataset ofac-sdn]

import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { csvFiles, csvRecord } from "../src/lib/downloads.ts";
import type { Entity, SourceMeta } from "../src/lib/schema.ts";
import { adapters, getAdapter } from "./datasets/registry.ts";
import type { DatasetAdapter } from "./datasets/types.ts";
import { toJson, writeFileAtomic } from "./lib/files.ts";
import { EXPORTS_DIR, resolveSnapshotDir } from "./paths.ts";
import { readEntities, readMeta } from "./snapshot.ts";

export interface ExportedFile {
  file: string;
  bytes: number;
  /** Data rows (CSV) or entities (JSON). */
  rows: number;
}

export interface ExportResult {
  dataset: string;
  dir: string;
  files: ExportedFile[];
}

/** entities.json: a JSON array, one entity per line. */
export function entitiesJson(entities: readonly Entity[]): string {
  if (entities.length === 0) return "[]\n";
  return `[\n${entities.map((e) => JSON.stringify(e)).join(",\n")}\n]\n`;
}

/** Every CSV for a dataset, keyed by file name. */
export function buildCsvs(
  entities: readonly Entity[],
  officialRecordUrl: (sourceId: string) => string,
): { file: string; text: string; rows: number }[] {
  return csvFiles(officialRecordUrl).map((spec) => {
    const columns = spec.columns as {
      value: (row: unknown) => string | number | boolean | undefined;
    }[];
    const parts = [csvRecord(spec.columns.map((c) => c.name))];
    let rows = 0;
    for (const e of entities) {
      for (const row of spec.rows(e) as unknown[]) {
        parts.push(csvRecord(columns.map((c) => c.value(row))));
        rows++;
      }
    }
    return { file: spec.file, text: parts.join(""), rows };
  });
}

export function exportMeta(
  adapter: DatasetAdapter,
  meta: SourceMeta,
  files: ExportedFile[],
  generatedAt: string,
) {
  return {
    dataset: adapter.id,
    title: adapter.title,
    publisher: adapter.publisher,
    license: adapter.license,
    sourceUrl: adapter.sourceUrl,
    dataAsOf: meta.dataAsOf,
    ...(meta.lastModified ? { sourceLastModified: meta.lastModified } : {}),
    sourceSha256: meta.sha256,
    entityCount: meta.entityCount,
    kinds: meta.kinds,
    fetchedAt: meta.fetchedAt,
    generatedAt,
    files,
  };
}

export async function exportDataset(
  snapshotDir: string,
  adapter: DatasetAdapter,
  outDir: string,
  now: () => Date = () => new Date(),
): Promise<ExportResult> {
  const meta = await readMeta(snapshotDir, adapter.id);
  const entities = await readEntities(snapshotDir, adapter.id);
  if (!meta || !entities) {
    throw new Error(`${adapter.id}: no snapshot in ${snapshotDir} (run pnpm data:refresh first)`);
  }
  const dir = join(outDir, adapter.id);
  const files: ExportedFile[] = [];
  const write = async (file: string, text: string, rows: number) => {
    await writeFileAtomic(join(dir, file), text);
    files.push({ file, bytes: Buffer.byteLength(text), rows });
  };

  await write("entities.json", entitiesJson(entities), entities.length);
  for (const csv of buildCsvs(entities, (id) => adapter.officialRecordUrl(id))) {
    await write(csv.file, csv.text, csv.rows);
  }
  const metaText = toJson(exportMeta(adapter, meta, files, now().toISOString()));
  await writeFileAtomic(join(dir, "meta.json"), metaText);
  files.push({ file: "meta.json", bytes: Buffer.byteLength(metaText), rows: 1 });
  return { dataset: adapter.id, dir, files };
}

async function main() {
  const { values } = parseArgs({
    options: {
      "data-dir": { type: "string" },
      out: { type: "string" },
      dataset: { type: "string", multiple: true },
    },
  });
  const snapshotDir = resolve(values["data-dir"] ?? resolveSnapshotDir());
  const outDir = resolve(values.out ?? EXPORTS_DIR);
  const selected = values.dataset?.map(getAdapter) ?? [...adapters];
  for (const adapter of selected) {
    const started = performance.now();
    const result = await exportDataset(snapshotDir, adapter, outDir);
    const seconds = ((performance.now() - started) / 1000).toFixed(2);
    console.error(`${adapter.id}: exported from ${snapshotDir} to ${result.dir} in ${seconds} s`);
    for (const f of result.files) {
      console.error(
        `  ${f.file.padEnd(18)} ${String(f.rows).padStart(7)} rows  ${(f.bytes / 2 ** 20).toFixed(2)} MiB`,
      );
    }
  }
}

if (import.meta.main) await main();
