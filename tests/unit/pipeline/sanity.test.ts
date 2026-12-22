import { describe, expect, it } from "vitest";
import { diffEntities } from "../../../pipeline/diff.ts";
import { DEFAULT_SANITY, runSanityChecks, type SanityInput } from "../../../pipeline/sanity.ts";
import type { Entity, SourceMeta } from "../../../src/lib/schema.ts";
import { makeEntity } from "../factories.ts";

const many = (n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => makeEntity(String(from + i)));

const meta = (dataAsOf: string, entityCount: number): SourceMeta => ({
  dataset: "ofac-sdn",
  dataAsOf,
  sourceUrl: "https://example.test/x.xml",
  sha256: "0".repeat(64),
  bytes: 1,
  entityCount,
  kinds: { person: 0, organization: entityCount, vessel: 0, aircraft: 0 },
  fetchedAt: "2026-12-17T23:00:00.000Z",
  lastChecked: "2026-12-17T23:00:00.000Z",
});

function check(prev: Entity[] | null, next: Entity[], dataAsOf = "2026-12-18") {
  const input: SanityInput = {
    previous: prev ? { meta: meta("2026-12-17", prev.length), entityCount: prev.length } : null,
    dataAsOf,
    entities: next,
    diff: prev ? diffEntities(prev, next) : null,
  };
  const result = runSanityChecks(input, DEFAULT_SANITY);
  return { ok: result.ok, failed: result.checks.filter((c) => !c.ok).map((c) => c.name) };
}

describe("sanity checks", () => {
  it("pass for a first snapshot", () => {
    expect(check(null, many(10))).toEqual({ ok: true, failed: [] });
  });

  it("fail for an empty source", () => {
    expect(check(null, []).failed).toEqual(["not empty"]);
  });

  it("allow a 3 % change in entity count but not more", () => {
    const prev = many(100);
    expect(check(prev, many(103)).ok).toBe(true);
    expect(check(prev, many(104)).failed).toContain("entity count change");
    expect(check(prev, many(96)).failed).toContain("entity count change");
  });

  it("fail when dataAsOf goes backwards", () => {
    expect(check(many(10), many(10), "2026-12-16").failed).toEqual(["dataAsOf not older"]);
    expect(check(many(10), many(10), "2026-12-17").ok).toBe(true);
  });

  it("fail when more than 10 % of entities change", () => {
    const prev = many(100);
    const next = prev.map((e, i) => (i < 11 ? { ...e, programs: ["CHANGED"] } : e));
    expect(check(prev, next).failed).toEqual(["share of entities changed"]);
    expect(check(prev, next.slice(0, 10).concat(prev.slice(10))).ok).toBe(true);
  });

  it("fail when more than N entities lack required fields", () => {
    const missing = (i: number) => makeEntity(String(i), { programs: [] });
    const ok = [...many(10), ...Array.from({ length: 20 }, (_, i) => missing(100 + i))];
    expect(check(null, ok).ok).toBe(true);
    const bad = [...ok, missing(200)];
    expect(check(null, bad).failed).toEqual(["required fields"]);
    const { listedOn: _, ...noDate } = makeEntity("300");
    const detail = runSanityChecks(
      { previous: null, dataAsOf: "2026-12-18", entities: [noDate], diff: null },
      { ...DEFAULT_SANITY, maxMissingRequired: 0 },
    ).checks.find((c) => c.name === "required fields");
    expect(detail).toMatchObject({ ok: false, detail: expect.stringContaining("listedOn: 1") });
  });
});
