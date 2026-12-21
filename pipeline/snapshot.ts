// Reading and writing a snapshot directory (PLAN.md §5.3):
//
//   datasets/<id>/meta.json        SourceMeta
//   datasets/<id>/entities.ndjson  one entity per line, sorted by id
//   datasets/<id>/tombstones.json  removed entities: id, name, removedOn
//   changes/<date>.json            ChangeLog: per dataset, added/removed/modified

import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  ChangeLog,
  type Entity,
  SourceMeta,
  type Tombstone,
  Tombstones,
} from "../src/lib/schema.ts";
import { readJsonIfExists, toJson, writeFileAtomic } from "./lib/files.ts";

export const datasetDir = (root: string, dataset: string) => join(root, "datasets", dataset);
export const metaPath = (root: string, dataset: string) =>
  join(datasetDir(root, dataset), "meta.json");
export const entitiesPath = (root: string, dataset: string) =>
  join(datasetDir(root, dataset), "entities.ndjson");
export const tombstonesPath = (root: string, dataset: string) =>
  join(datasetDir(root, dataset), "tombstones.json");
export const changesDir = (root: string) => join(root, "changes");
export const changeLogPath = (root: string, date: string) => join(changesDir(root), `${date}.json`);

export async function readMeta(root: string, dataset: string): Promise<SourceMeta | null> {
  const raw = await readJsonIfExists(metaPath(root, dataset));
  return raw === undefined ? null : SourceMeta.parse(raw);
}

export async function readTombstones(root: string, dataset: string): Promise<Tombstone[]> {
  const raw = await readJsonIfExists(tombstonesPath(root, dataset));
  return raw === undefined ? [] : Tombstones.parse(raw);
}

export async function readChangeLog(root: string, date: string): Promise<ChangeLog | null> {
  const raw = await readJsonIfExists(changeLogPath(root, date));
  return raw === undefined ? null : ChangeLog.parse(raw);
}

/** Dates that have a change log, newest first. */
export async function listChangeDates(root: string): Promise<string[]> {
  try {
    const names = await readdir(changesDir(root));
    return names
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n))
      .map((n) => n.slice(0, 10))
      .sort()
      .reverse();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * Stream the entities of a snapshot. They were validated when written, so
 * they are only JSON-parsed here; null if the dataset has no snapshot yet.
 */
export async function readEntities(root: string, dataset: string): Promise<Entity[] | null> {
  const path = entitiesPath(root, dataset);
  const out: Entity[] = [];
  try {
    const lines = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity });
    for await (const line of lines) if (line) out.push(JSON.parse(line) as Entity);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return out;
}

/** One entity per line, in the given order (callers sort by id). */
export const toNdjson = (entities: readonly Entity[]): string =>
  entities.map((e) => `${JSON.stringify(e)}\n`).join("");

export async function writeEntities(root: string, dataset: string, entities: readonly Entity[]) {
  await writeFileAtomic(entitiesPath(root, dataset), toNdjson(entities));
}

export async function writeMeta(root: string, meta: SourceMeta) {
  await writeFileAtomic(metaPath(root, meta.dataset), toJson(SourceMeta.parse(meta)));
}

export async function writeTombstones(root: string, dataset: string, tombstones: Tombstone[]) {
  await writeFileAtomic(tombstonesPath(root, dataset), toJson(Tombstones.parse(tombstones)));
}

export async function writeChangeLog(root: string, log: ChangeLog) {
  const sorted: ChangeLog = {
    date: log.date,
    datasets: Object.fromEntries(Object.entries(log.datasets).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  await writeFileAtomic(changeLogPath(root, log.date), toJson(ChangeLog.parse(sorted)));
}
