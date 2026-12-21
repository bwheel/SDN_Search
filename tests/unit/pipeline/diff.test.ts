import { describe, expect, it } from "vitest";
import {
  changedFields,
  commitMessage,
  compareEntityIds,
  compareSourceIds,
  diffEntities,
  mergeChangeSets,
  toChangeSet,
  updateTombstones,
} from "../../../pipeline/diff.ts";
import type { ChangeSet } from "../../../src/lib/schema.ts";
import { makeEntity } from "../factories.ts";

describe("id ordering", () => {
  it("orders numeric source ids numerically, before non-numeric ones", () => {
    expect(["10", "9", "a", "100", "B"].sort(compareSourceIds)).toEqual([
      "9",
      "10",
      "100",
      "B",
      "a",
    ]);
  });

  it("orders entity ids by dataset, then source id", () => {
    const ids = ["un:2", "ofac-sdn:10", "ofac-sdn:9"];
    expect(ids.sort(compareEntityIds)).toEqual(["ofac-sdn:9", "ofac-sdn:10", "un:2"]);
  });
});

describe("diffEntities", () => {
  const a = makeEntity("1");
  const b = makeEntity("2");
  const c = makeEntity("3");

  it("finds nothing when the snapshots are equal", () => {
    expect(diffEntities([a, b], [b, a])).toEqual({ added: [], removed: [], modified: [] });
  });

  it("finds added, removed and modified entities, sorted by id", () => {
    const b2 = makeEntity("2", { programs: ["IRAN"], remarks: "new" });
    const d = makeEntity("10");
    const diff = diffEntities([a, b, c], [d, b2, a]);
    expect(diff.added.map((e) => e.id)).toEqual(["ofac-sdn:10"]);
    expect(diff.removed.map((e) => e.id)).toEqual(["ofac-sdn:3"]);
    expect(diff.modified).toEqual([{ entity: b2, fields: ["programs", "remarks"] }]);
  });

  it("names a field that was removed", () => {
    expect(changedFields(makeEntity("1", { remarks: "x" }), makeEntity("1"))).toEqual(["remarks"]);
  });
});

describe("toChangeSet and commitMessage", () => {
  it("records ids and names", () => {
    const diff = diffEntities(
      [makeEntity("1")],
      [makeEntity("2"), makeEntity("1", { programs: ["X"] })],
    );
    const cs = toChangeSet(diff, "2026-12-18", "2026-12-17");
    expect(cs).toEqual({
      dataAsOf: "2026-12-18",
      previousDataAsOf: "2026-12-17",
      added: [{ id: "ofac-sdn:2", name: "ENTITY 2" }],
      removed: [],
      modified: [{ id: "ofac-sdn:1", name: "ENTITY 1", fields: ["programs"] }],
    });
    expect(commitMessage("ofac-sdn", "2026-12-18", cs)).toBe(
      "ofac-sdn: data as of 2026-12-18 (+1 −0 ~1)",
    );
  });
});

describe("mergeChangeSets (two refreshes with the same date)", () => {
  const ref = (n: string) => ({ id: `ofac-sdn:${n}`, name: `ENTITY ${n}` });
  const cs = (parts: Partial<ChangeSet>): ChangeSet => ({
    dataAsOf: "2026-12-18",
    previousDataAsOf: "2026-12-17",
    added: [],
    removed: [],
    modified: [],
    ...parts,
  });

  it("composes the two diffs", () => {
    const earlier = cs({
      added: [ref("1"), ref("2")],
      removed: [ref("3"), ref("4")],
      modified: [
        { ...ref("5"), fields: ["names"] },
        { ...ref("6"), fields: ["names"] },
      ],
    });
    const later = cs({
      previousDataAsOf: "2026-12-18",
      added: [ref("3"), ref("7")],
      removed: [ref("1"), ref("6")],
      modified: [
        { ...ref("2"), fields: ["programs"] },
        { ...ref("5"), fields: ["addresses"] },
        { ...ref("8"), fields: ["facts"] },
      ],
    });
    expect(mergeChangeSets(earlier, later)).toEqual(
      cs({
        // 1: added then removed → gone. 2: added then modified → added.
        // 3: removed then re-added, no known field change → not listed.
        added: [ref("2"), ref("7")],
        removed: [ref("4"), ref("6")],
        modified: [
          { ...ref("5"), fields: ["names", "addresses"] },
          { ...ref("8"), fields: ["facts"] },
        ],
      }),
    );
  });
});

describe("updateTombstones", () => {
  it("adds removed entities, drops re-listed ones, and sorts by id", () => {
    const existing = [
      { id: "ofac-sdn:5", name: "ENTITY 5", removedOn: "2026-01-01" },
      { id: "ofac-sdn:20", name: "ENTITY 20", removedOn: "2026-01-01" },
    ];
    const result = updateTombstones(
      existing,
      { added: [makeEntity("5")], removed: [makeEntity("100"), makeEntity("3")] },
      "2026-12-18",
    );
    expect(result).toEqual([
      { id: "ofac-sdn:3", name: "ENTITY 3", removedOn: "2026-12-18" },
      { id: "ofac-sdn:20", name: "ENTITY 20", removedOn: "2026-01-01" },
      { id: "ofac-sdn:100", name: "ENTITY 100", removedOn: "2026-12-18" },
    ]);
  });
});
