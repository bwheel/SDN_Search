// Build-time data for the entity, tombstone and change pages (PLAN.md §7.1,
// §7.2): every entity, tombstone and change log in the snapshot the site is
// built from, plus the indexes the pages need (relationships in both
// directions, each entry's history). Loaded once per build and shared by all
// pages. Only runs in Node.

import {
  listChangeDates,
  readChangeLog,
  readEntities,
  readTombstones,
} from "../../pipeline/snapshot.ts";
import { entityPath } from "../search/ui/csv.ts";
import {
  type HistoryEvent,
  historyIndex,
  type InboundRelation,
  inboundRelations,
} from "./entity-view.ts";
import type { ChangeLog, Entity, Tombstone } from "./schema.ts";
import { type DatasetInfo, getDatasets, snapshotRoot } from "./site-data.ts";

/** Where an entity id leads on this site: a live page, a tombstone, or nowhere. */
export interface PageRef {
  /** Site path, relative to the base: "entity/ofac-sdn/7157/". */
  path: string;
  removed: boolean;
}

export interface EntityData {
  datasets: Map<string, DatasetInfo>;
  entities: Map<string, Entity>;
  tombstones: Map<string, Tombstone>;
  /** Change logs, newest first, limited to enabled datasets. */
  changeLogs: ChangeLog[];
  inbound: Map<string, InboundRelation[]>;
  history: Map<string, HistoryEvent[]>;
}

let cached: Promise<EntityData> | undefined;

export function getEntityData(): Promise<EntityData> {
  cached ??= load();
  return cached;
}

async function load(): Promise<EntityData> {
  const root = snapshotRoot();
  const infos = await getDatasets();
  const datasets = new Map(infos.map((d) => [d.id, d]));
  const entities = new Map<string, Entity>();
  const tombstones = new Map<string, Tombstone>();
  for (const d of infos) {
    for (const e of (await readEntities(root, d.id)) ?? []) entities.set(e.id, e);
    for (const t of await readTombstones(root, d.id)) {
      // A re-listed entry loses its tombstone (§5.4); if one lingers, the live page wins.
      if (!entities.has(t.id)) tombstones.set(t.id, t);
    }
  }
  const changeLogs: ChangeLog[] = [];
  for (const date of await listChangeDates(root)) {
    const log = await readChangeLog(root, date);
    if (!log) continue;
    const kept = Object.entries(log.datasets).filter(([id]) => datasets.has(id));
    if (kept.length > 0) changeLogs.push({ date: log.date, datasets: Object.fromEntries(kept) });
  }
  return {
    datasets,
    entities,
    tombstones,
    changeLogs,
    inbound: inboundRelations(entities.values()),
    history: historyIndex(changeLogs),
  };
}

/** "ofac-sdn:7157" → its page on this site, if it has one. */
export function pageRef(data: EntityData, id: string): PageRef | null {
  const live = data.entities.get(id);
  if (live) return { path: entityPath(live.dataset, live.sourceId), removed: false };
  const gone = data.tombstones.get(id);
  if (gone) {
    const [dataset, ...rest] = gone.id.split(":");
    return { path: entityPath(dataset ?? "", rest.join(":")), removed: true };
  }
  return null;
}

/** The dates that have a change log page. */
export const changeDates = (data: EntityData): Set<string> =>
  new Set(data.changeLogs.map((l) => l.date));
