// What the entity, tombstone and change pages show, worked out from the
// snapshot: relationships in both directions, each entry's history from the
// change logs, and the words used for fields, facts and names. Pure functions
// only; src/lib/entity-data.ts loads the data and calls them at build time.

import { formatCount } from "./format.ts";
import type { ChangeLog, ChangeSet, Entity, Fact, Name, NameType } from "./schema.ts";

/** Append to the list under `key`, creating it if needed. */
function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// ── Relationships ─────────────────────────────────────────────────────────

/** Another entry whose record names this one (the reverse of a relationship). */
export interface InboundRelation {
  /** The entry that records the relationship. */
  id: string;
  name: string;
  /** As the other entry records it, e.g. "Owned or Controlled By". */
  type: string;
}

const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/**
 * For each entity id, the other entries that name it in their relationships,
 * sorted by relationship type, then name. OFAC records almost every
 * relationship on one side only (9,325 of 9,365 in December 2026), so
 * without this an owner's page would not show what it owns.
 */
export function inboundRelations(entities: Iterable<Entity>): Map<string, InboundRelation[]> {
  const out = new Map<string, InboundRelation[]>();
  for (const e of entities) {
    const seen = new Set<string>();
    for (const r of e.relationships) {
      if (r.targetId === e.id) continue;
      const key = `${r.targetId}\u0000${r.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pushTo(out, r.targetId, { id: e.id, name: e.name, type: r.type });
    }
  }
  for (const list of out.values()) {
    list.sort((a, b) => byText(a.type, b.type) || byText(a.name, b.name) || byText(a.id, b.id));
  }
  return out;
}

// ── Change history ────────────────────────────────────────────────────────

export type ChangeAction = "added" | "removed" | "modified";

export interface HistoryEvent {
  /** The change log's date (YYYY-MM-DD), which names its page. */
  date: string;
  action: ChangeAction;
  /** Top-level Entity fields that changed (modified only). */
  fields: string[];
}

/** For each entity id, every change log entry about it, newest first. */
export function historyIndex(logs: Iterable<ChangeLog>): Map<string, HistoryEvent[]> {
  const out = new Map<string, HistoryEvent[]>();
  const push = (id: string, event: HistoryEvent) => pushTo(out, id, event);
  for (const log of logs) {
    for (const set of Object.values(log.datasets)) {
      for (const r of set.added) push(r.id, { date: log.date, action: "added", fields: [] });
      for (const r of set.removed) push(r.id, { date: log.date, action: "removed", fields: [] });
      for (const r of set.modified) {
        push(r.id, { date: log.date, action: "modified", fields: r.fields });
      }
    }
  }
  const order: Record<ChangeAction, number> = { removed: 0, modified: 1, added: 2 };
  for (const list of out.values()) {
    list.sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : order[a.action] - order[b.action],
    );
  }
  return out;
}

/** Words for the top-level Entity fields a change log lists as changed. */
export const FIELD_LABELS: Record<string, string> = {
  kind: "type",
  name: "primary name",
  names: "names and aliases",
  programs: "programs",
  sanctionTypes: "sanction types",
  legalAuthorities: "legal authorities",
  listedOn: "listing date",
  countries: "countries",
  addresses: "addresses",
  identifiers: "identity documents",
  facts: "details",
  relationships: "related entries",
  remarks: "remarks",
};

/** ["names", "addresses"] → "names and aliases, addresses". */
export const fieldList = (fields: readonly string[]): string =>
  fields.map((f) => FIELD_LABELS[f] ?? f).join(", ");

export interface ChangeCounts {
  added: number;
  removed: number;
  modified: number;
}

export const changeCounts = (set: ChangeSet): ChangeCounts => ({
  added: set.added.length,
  removed: set.removed.length,
  modified: set.modified.length,
});

/** Signed counts, as in the commit messages but grouped: "+1,511 −3 ~41". */
export const countsText = (c: ChangeCounts): string =>
  `+${formatCount(c.added)} \u2212${formatCount(c.removed)} ~${formatCount(c.modified)}`;

/** The same in words: "1,511 added, 3 removed, 41 changed". */
export const countsWords = (c: ChangeCounts): string =>
  `${formatCount(c.added)} added, ${formatCount(c.removed)} removed, ${formatCount(c.modified)} changed`;

// Case, accents and punctuation ignored ("'ABD AL-NASIR" files under A);
// numbers compared as numbers ("FLEET 2" before "FLEET 10").
const nameCollator = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
  ignorePunctuation: true,
});

/**
 * Change-log entries in alphabetical order of name, for the per-date change
 * page: a large update is far easier to scan by name than in id
 * order. Ties fall back to the exact name, then the id, so the order is stable.
 */
export function sortedByName<T extends { id: string; name: string }>(refs: readonly T[]): T[] {
  return [...refs].sort(
    (a, b) =>
      nameCollator.compare(a.name, b.name) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

// ── Names ─────────────────────────────────────────────────────────────────

export const NAME_TYPE_LABELS: Record<NameType, string> = {
  primary: "Primary name",
  aka: "Alias (a.k.a.)",
  fka: "Former name (f.k.a.)",
  nka: "New name (n.k.a.)",
};

const NAME_TYPE_ORDER: Record<NameType, number> = { primary: 0, aka: 1, fka: 2, nka: 3 };

/** Names in reading order: primary first, then by type; strong before weak; source order otherwise. */
export function orderedNames(names: readonly Name[]): Name[] {
  return names
    .map((n, i) => ({ n, i }))
    .sort(
      (a, b) =>
        NAME_TYPE_ORDER[a.n.type] - NAME_TYPE_ORDER[b.n.type] ||
        Number(a.n.weak) - Number(b.n.weak) ||
        a.i - b.i,
    )
    .map(({ n }) => n);
}

const scriptNames = new Intl.DisplayNames(["en"], { type: "script", fallback: "code" });

/** Where ICU's short names ("Simplified") say too little on their own. */
const SCRIPT_NAMES: Record<string, string> = {
  Hans: "Chinese (simplified)",
  Hant: "Chinese (traditional)",
};

/** ISO 15924 code → English name: "Cyrl" → "Cyrillic", "Hans" → "Chinese (simplified)". */
export function scriptName(code: string | undefined): string {
  if (!code) return "";
  return SCRIPT_NAMES[code] ?? scriptNames.of(code) ?? code;
}

// ── Facts ─────────────────────────────────────────────────────────────────

/**
 * Facts about the sanctions themselves rather than the entry (secondary
 * sanctions risk, directive dates, statute notes). The page groups them with
 * the programs instead of under "Personal details".
 */
const SANCTIONS_FACT =
  /sanction|executive order|directive|caatsa|paipa|peesa|ifca|transactions prohibited|listing date|effective date/i;

export const isSanctionsFact = (fact: Pick<Fact, "type">): boolean =>
  SANCTIONS_FACT.test(fact.type);

export interface FactGroup {
  type: string;
  facts: Fact[];
}

/** Facts grouped by type, keeping the order each type first appears in. */
export function groupFacts(facts: readonly Fact[]): FactGroup[] {
  const groups = new Map<string, Fact[]>();
  for (const f of facts) {
    pushTo(groups, f.type, f);
  }
  return [...groups].map(([type, list]) => ({ type, facts: list }));
}

export function splitFacts(facts: readonly Fact[]): {
  details: FactGroup[];
  sanctions: FactGroup[];
} {
  return {
    details: groupFacts(facts.filter((f) => !isSanctionsFact(f))),
    sanctions: groupFacts(facts.filter(isSanctionsFact)),
  };
}

export const DETAILS_HEADINGS: Record<Entity["kind"], string> = {
  person: "Personal details",
  organization: "Organization details",
  vessel: "Vessel details",
  aircraft: "Aircraft details",
};
