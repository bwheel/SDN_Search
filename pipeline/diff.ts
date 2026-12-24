// Diff two snapshots of a dataset, produce the change set for
// changes/<date>.json, and keep tombstones.json up to date (PLAN.md §5.3, §5.4).

import type { ChangeSet, Entity, Tombstone } from "../src/lib/schema.ts";

export interface EntityDiff {
  added: Entity[];
  removed: Entity[];
  modified: { entity: Entity; fields: string[] }[];
}

/** Order source ids numerically when both are numbers, else as strings. */
export function compareSourceIds(a: string, b: string): number {
  const na = /^\d+$/.test(a);
  const nb = /^\d+$/.test(b);
  if (na && nb) return Number(a) - Number(b) || (a < b ? -1 : a > b ? 1 : 0);
  if (na !== nb) return na ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Order "dataset:sourceId" ids by dataset, then source id. */
export function compareEntityIds(a: string, b: string): number {
  const [da = "", sa = ""] = splitId(a);
  const [db = "", sb = ""] = splitId(b);
  if (da !== db) return da < db ? -1 : 1;
  return compareSourceIds(sa, sb);
}

function splitId(id: string): [string, string] {
  const i = id.indexOf(":");
  return [id.slice(0, i), id.slice(i + 1)];
}

export const byEntityId = <T extends { id: string }>(a: T, b: T) => compareEntityIds(a.id, b.id);

/** Top-level fields whose values differ, in the order they appear in `b`. */
export function changedFields(a: Entity, b: Entity): string[] {
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return keys.filter((k) => JSON.stringify(ra[k]) !== JSON.stringify(rb[k]));
}

export function diffEntities(prev: Iterable<Entity>, next: Iterable<Entity>): EntityDiff {
  const before = new Map<string, Entity>();
  for (const e of prev) before.set(e.id, e);
  const diff: EntityDiff = { added: [], removed: [], modified: [] };
  const seen = new Set<string>();
  for (const e of next) {
    seen.add(e.id);
    const old = before.get(e.id);
    if (!old) diff.added.push(e);
    else {
      const fields = changedFields(old, e);
      if (fields.length > 0) diff.modified.push({ entity: e, fields });
    }
  }
  for (const [id, e] of before) if (!seen.has(id)) diff.removed.push(e);
  diff.added.sort(byEntityId);
  diff.removed.sort(byEntityId);
  diff.modified.sort((a, b) => compareEntityIds(a.entity.id, b.entity.id));
  return diff;
}

export const diffCounts = (d: EntityDiff | ChangeSet) => ({
  added: d.added.length,
  removed: d.removed.length,
  modified: d.modified.length,
});

export const isEmptyDiff = (d: EntityDiff | ChangeSet) =>
  d.added.length + d.removed.length + d.modified.length === 0;

export function toChangeSet(
  diff: EntityDiff,
  dataAsOf: string,
  previousDataAsOf: string,
): ChangeSet {
  return {
    dataAsOf,
    previousDataAsOf,
    added: diff.added.map((e) => ({ id: e.id, name: e.name })),
    removed: diff.removed.map((e) => ({ id: e.id, name: e.name })),
    modified: diff.modified.map(({ entity, fields }) => ({
      id: entity.id,
      name: entity.name,
      fields,
    })),
  };
}

/**
 * Combine two change sets for the same date (A→B, then B→C) into one (A→C).
 * This happens when a source publishes twice with the same "data as of" date.
 * An entity added then removed disappears; one removed then re-added counts as
 * modified only if a field change is known.
 */
export function mergeChangeSets(earlier: ChangeSet, later: ChangeSet): ChangeSet {
  type State = { kind: "added" | "removed" | "modified"; name: string; fields: string[] };
  const index = (cs: ChangeSet) => {
    const m = new Map<string, State>();
    for (const r of cs.added) m.set(r.id, { kind: "added", name: r.name, fields: [] });
    for (const r of cs.removed) m.set(r.id, { kind: "removed", name: r.name, fields: [] });
    for (const r of cs.modified) m.set(r.id, { kind: "modified", name: r.name, fields: r.fields });
    return m;
  };
  const e1 = index(earlier);
  const e2 = index(later);
  const out: ChangeSet = {
    dataAsOf: later.dataAsOf,
    previousDataAsOf: earlier.previousDataAsOf,
    added: [],
    removed: [],
    modified: [],
  };
  for (const id of new Set([...e1.keys(), ...e2.keys()])) {
    const s1 = e1.get(id);
    const s2 = e2.get(id);
    const inB = s2 ? s2.kind !== "added" : s1?.kind !== "removed";
    const inA = s1 ? s1.kind !== "added" : inB;
    const inC = s2 ? s2.kind !== "removed" : inB;
    const name = (s2 ?? s1)?.name ?? id;
    if (!inA && inC) out.added.push({ id, name });
    else if (inA && !inC) out.removed.push({ id, name });
    else if (inA && inC) {
      const fields = [...new Set([...(s1?.fields ?? []), ...(s2?.fields ?? [])])];
      if (fields.length > 0) out.modified.push({ id, name, fields });
    }
  }
  out.added.sort(byEntityId);
  out.removed.sort(byEntityId);
  out.modified.sort(byEntityId);
  return out;
}

/** Add tombstones for removed entities; drop those of entities listed again. */
export function updateTombstones(
  existing: readonly Tombstone[],
  diff: Pick<EntityDiff, "added" | "removed">,
  removedOn: string,
): Tombstone[] {
  const byId = new Map(existing.map((t) => [t.id, t]));
  for (const e of diff.added) byId.delete(e.id);
  for (const e of diff.removed) byId.set(e.id, { id: e.id, name: e.name, removedOn });
  return [...byId.values()].sort(byEntityId);
}

/** "ofac-sdn: data as of 2026-12-18 (+12 −3 ~41)" */
export function commitMessage(dataset: string, dataAsOf: string, d: EntityDiff | ChangeSet) {
  const c = diffCounts(d);
  return `${dataset}: data as of ${dataAsOf} (+${c.added} −${c.removed} ~${c.modified})`;
}

/** "ofac-sdn: baseline, data as of 2026-12-18 (19635 entities)" */
export const baselineCommitMessage = (dataset: string, dataAsOf: string, entityCount: number) =>
  `${dataset}: baseline, data as of ${dataAsOf} (${entityCount} entities)`;

/** "ofac-sdn: data as of 2026-12-18 republished unchanged (Last-Modified …)" */
export const republishedCommitMessage = (dataset: string, dataAsOf: string, lastModified: string) =>
  `${dataset}: data as of ${dataAsOf} republished unchanged (Last-Modified ${lastModified})`;

/** "ofac-sdn: checked 2026-12-24, no change" */
export const checkedCommitMessage = (dataset: string, checkedAt: string) =>
  `${dataset}: checked ${checkedAt.slice(0, 10)}, no change`;
