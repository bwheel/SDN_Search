import { describe, expect, it } from "vitest";
import { normalizeIdentifier } from "../../src/lib/normalize.ts";
import { ChangeLog, Entity, SourceMeta } from "../../src/lib/schema.ts";
import { makeEntity } from "./factories.ts";

const issues = (value: unknown) =>
  Entity.safeParse(value).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("Entity schema", () => {
  it("accepts a minimal entity", () => {
    expect(issues(makeEntity("1"))).toEqual([]);
  });

  it("requires id to be dataset:sourceId", () => {
    expect(issues(makeEntity("1", { id: "ofac-sdn:2" }))).toEqual([
      "id: id must be dataset:sourceId",
    ]);
  });

  it("requires name to be one of the primary names", () => {
    const e = makeEntity("1", {
      name: "X",
      names: [{ full: "Y", type: "primary", weak: false }],
    });
    expect(issues(e)).toEqual(["name: name must be a primary name"]);
  });

  it("requires at least one name", () => {
    expect(issues(makeEntity("1", { names: [] }))).toContain(
      "names: Too small: expected array to have >=1 items",
    );
  });

  it("requires countries to be known, sorted and unique", () => {
    expect(issues(makeEntity("1", { countries: ["RU", "IR"] as never }))).toEqual([
      "countries: must be sorted and unique",
    ]);
    expect(issues(makeEntity("1", { countries: ["ZZ"] as never }))).toEqual([
      "countries.0: unknown country code",
    ]);
  });

  it("rejects bad dates, untrimmed text, unknown keys and bad scripts", () => {
    expect(issues(makeEntity("1", { listedOn: "2020-02-30" }))).toHaveLength(1);
    expect(issues(makeEntity("1", { programs: [" SDGT"] }))).toEqual([
      "programs.0: must not start or end with whitespace",
    ]);
    expect(issues({ ...makeEntity("1"), extra: 1 })).toHaveLength(1);
    expect(
      issues(
        makeEntity("1", {
          names: [{ full: "ENTITY 1", type: "primary", weak: false, script: "latin" }],
        }),
      ),
    ).toHaveLength(1);
  });

  it("rejects a date range that ends before it starts", () => {
    const e = makeEntity("1", {
      facts: [
        {
          type: "Birth date",
          value: "x",
          date: { from: "2000-01-02", to: "2000-01-01", approximate: false },
        },
      ],
    });
    expect(issues(e)).toEqual(["facts.0.date: from must not be after to"]);
  });

  it("outputs keys in schema order whatever the input order (stable ndjson)", () => {
    const e = makeEntity("1", { remarks: "r" });
    const shuffled = Object.fromEntries(Object.entries(e).reverse());
    expect(Object.keys(Entity.parse(shuffled))).toEqual([
      "id",
      "dataset",
      "sourceId",
      "kind",
      "name",
      "names",
      "programs",
      "sanctionTypes",
      "legalAuthorities",
      "listedOn",
      "countries",
      "addresses",
      "identifiers",
      "facts",
      "relationships",
      "remarks",
    ]);
    expect(JSON.stringify(Entity.parse(shuffled))).toBe(JSON.stringify(Entity.parse(e)));
  });
});

describe("snapshot file schemas", () => {
  it("validate meta.json and change logs", () => {
    expect(
      SourceMeta.safeParse({
        dataset: "ofac-sdn",
        dataAsOf: "2026-12-18",
        sourceUrl: "https://example.test/x.xml",
        sha256: "0".repeat(64),
        bytes: 1,
        entityCount: 1,
        kinds: { person: 1, organization: 0, vessel: 0, aircraft: 0 },
        fetchedAt: "2026-12-18T23:00:00.000Z",
        lastChecked: "2026-12-18T23:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(ChangeLog.safeParse({ date: "2026-12-18", datasets: { "Bad Id": {} } }).success).toBe(
      false,
    );
  });
});

describe("normalizeIdentifier", () => {
  it.each([
    ["AB 12-345/6", "AB123456"],
    ["IMO 9999991", "IMO9999991"],
    ["bc1q-xy.z", "BC1QXYZ"],
    ["Ａ１２", "A12"],
    ["--", ""],
  ])("%j → %j", (input, expected) => {
    expect(normalizeIdentifier(input)).toBe(expected);
  });
});
