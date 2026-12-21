// The index builder and the search engine, on the committed fictional fixture.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildIndexData,
  type DatasetInput,
  joinedPairs,
  writeIndex,
} from "../../../pipeline/build-index.ts";
import { identifierKeys, SearchEngine } from "../../../src/search/engine.ts";
import { INDEX_FORMAT, type Manifest } from "../../../src/search/format.ts";
import { engineFromData } from "../../golden/engine.ts";
import { makeEntity } from "../factories.ts";
import { parseFixture, tempDir } from "../helpers.ts";

const FIXTURES = [
  "person-v2",
  "organization",
  "vessel",
  "aircraft",
  "native-script",
  "weak-alias",
  "date-ranges",
  "missing-fields",
  "added",
];

let dataset: DatasetInput;
let engine: SearchEngine;

beforeAll(async () => {
  const { entities } = await parseFixture(FIXTURES);
  dataset = {
    info: { id: "ofac-sdn", title: "OFAC SDN", dataAsOf: "2026-11-27" },
    entities,
  };
  engine = engineFromData(buildIndexData([dataset]).data);
});

const top = (query: string, minScore = 0) => engine.search(query, { minScore }).results[0];

describe("buildIndexData", () => {
  it("writes one name row per distinct normalized name, strongest first", () => {
    const { data } = buildIndexData([dataset]);
    const names = data.summary.names.filter(
      ([e]) => data.summary.entities[e]?.[1] === "1006", // NORTHWIND EXAMPLE BANK
    );
    expect(names.map((n) => n[3])).toEqual([
      "NORTHWIND EXAMPLE BANK",
      "NORTHWIND BANK OF EXAMPLE",
      "NWE BANK",
      "NEB", // the weak alias comes last
    ]);
    expect(names.at(-1)?.[2]).toBe(1);
  });

  it("stores a transliteration only when it adds something", () => {
    const { data } = buildIndexData([dataset]);
    const rows = data.summary.names.filter(([e]) => data.summary.entities[e]?.[1] === "1005");
    const cyrillic = rows.find((r) => r[3].startsWith("ОБРАЗЦОВ"));
    const han = rows.find((r) => r[3].startsWith("奥"));
    // ОБРАЗЦОВ, Павел Иванович reads as the Latin primary name: nothing to add.
    expect(cyrillic?.[4]).toBe("");
    expect(han?.[4]).toMatch(/^ao bu la/);
  });

  it("indexes identifiers under every lookup key", () => {
    const { data } = buildIndexData([dataset]);
    expect(Object.keys(data.ids.ids)).toEqual(
      expect.arrayContaining(["IMO9999991", "9999991", "A1234567", "123456789", "EXTRAEDX"]),
    );
  });

  it("joins short words to the next one", () => {
    expect(joinedPairs("al qaida in iraq")).toEqual(["alqaida", "iniraq"]);
    expect(joinedPairs("abu bakr")).toEqual(["abubakr"]);
    expect(joinedPairs("vladimir putin")).toEqual([]);
  });

  it("covers every dataset given, in order", () => {
    const other: DatasetInput = {
      info: { id: "other-list", title: "Other", dataAsOf: "2026-11-01" },
      entities: [makeEntity("1", { id: "other-list:1", dataset: "other-list", name: "ENTITY 1" })],
    };
    const e = engineFromData(buildIndexData([dataset, other]).data);
    expect(e.search("entity 1").results[0]?.entity.id).toBe("other-list:1");
  });
});

describe("writeIndex", () => {
  it("writes content-hashed files and a manifest that names them", async () => {
    const dir = await tempDir();
    const { data } = buildIndexData([dataset]);
    const { manifest, files } = await writeIndex(data, dir, "2026-12-20T00:00:00.000Z");
    const written = (await readdir(dir)).sort();
    expect(written).toContain("manifest.json");
    expect(written).toHaveLength(files.length + 1);
    expect(manifest.format).toBe(INDEX_FORMAT);
    expect(manifest.tier1.summary.path).toMatch(/^summary\.[0-9a-f]{10}\.json$/);
    expect(Object.keys(manifest.translit).sort()).toEqual(["alphabetic", "cjk"]);
    const onDisk = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Manifest;
    expect(onDisk).toEqual(manifest);
    // Rewriting removes the old hashed files.
    await writeIndex(buildIndexData([{ ...dataset, entities: [] }]).data, dir, "x");
    expect((await readdir(dir)).length).toBe(files.length + 1);
  });
});

describe("SearchEngine", () => {
  it("finds names in any word order, with typos and punctuation", () => {
    for (const q of [
      "johnathan sample",
      "SAMPLE, Johnathan Quincy",
      "johnathan sampel",
      "jonathan sample",
      "sample-smith",
      "example trading company",
    ]) {
      expect(top(q)?.score, q).toBeGreaterThanOrEqual(80);
    }
    expect(top("johnathan sample")?.entity.id).toBe("ofac-sdn:1001");
  });

  it("explains a name match", () => {
    const r = top("ivan examplov");
    expect(r?.entity.id).toBe("ofac-sdn:1001");
    expect(r?.match).toMatchObject({ field: "name", text: "EXAMPLOV, Ivan", nameType: "fka" });
    expect(r?.match.ranges).toEqual([
      [0, 8],
      [10, 14],
    ]);
    expect(r?.label).toBe("strong");
  });

  it("returns entity summaries", () => {
    expect(top("sea example")?.entity).toEqual({
      id: "ofac-sdn:1003",
      dataset: "ofac-sdn",
      sourceId: "1003",
      name: "SEA EXAMPLE",
      kind: "vessel",
      programs: expect.any(Array),
      countries: expect.any(Array),
      listedOn: expect.any(String),
    });
  });

  it("penalizes a weak alias", () => {
    const r = engine
      .search("neb", { minScore: 0 })
      .results.find((x) => x.entity.id === "ofac-sdn:1006");
    expect(r?.match).toMatchObject({ text: "NEB", weak: true });
    expect(r?.score).toBeLessThanOrEqual(90);
  });

  it("matches native script both ways through transliteration", () => {
    expect(top("Образцов Павел")?.entity.id).toBe("ofac-sdn:1005");
    expect(top("obraztsov pavel")?.entity.id).toBe("ofac-sdn:1005");
    const viaTranslit = top("奥布拉兹佐夫");
    expect(viaTranslit?.entity.id).toBe("ofac-sdn:1005");
  });

  it("looks up identifiers exactly, scoring 100", () => {
    for (const q of ["A1234567", "a-123 4567", "passport A1234567", "9999991", "IMO 9999991"]) {
      const r = top(q);
      expect(r?.score, q).toBe(100);
      expect(r?.match.field, q).toBe("identifier");
    }
    expect(top("IMO 9999991")?.match).toMatchObject({
      text: "IMO 9999991",
      idType: "Vessel Registration Identification",
    });
    expect(identifierKeys("al")).toEqual([]);
    expect(identifierKeys("passport A1234567")).toEqual(["PASSPORTA1234567", "A1234567"]);
  });

  it("matches addresses and remarks below names", () => {
    const address = engine.search("sheikh zayed road dubai").results[0];
    expect(address?.entity.id).toBe("ofac-sdn:1002");
    expect(address?.match.field).toBe("address");
    expect(address?.score).toBeLessThanOrEqual(90);
    const remarks = engine
      .search("fictional entity for tests", { minScore: 0 })
      .results.find((r) => r.match.field === "remarks");
    expect(remarks?.entity.id).toBe("ofac-sdn:1001");
  });

  it("applies minScore and limit, and reports the total", () => {
    const all = engine.search("example", { minScore: 0, limit: 100 });
    const two = engine.search("example", { minScore: 0, limit: 2 });
    expect(two.results).toHaveLength(2);
    expect(two.total).toBe(all.total);
    expect(all.results.every((r, i, a) => i === 0 || (a[i - 1]?.score ?? 0) >= r.score)).toBe(true);
    expect(engine.search("example", { minScore: 101 }).results).toEqual([]);
  });

  it("filters by kind, program and country without changing scores", () => {
    const all = engine.search("example", { minScore: 0 });
    const ids = (filter: Parameters<SearchEngine["search"]>[1]) =>
      engine.search("example", { minScore: 0, ...filter }).results.map((r) => r.entity.id);
    const scoreOf = (id: string) => all.results.find((r) => r.entity.id === id)?.score;

    const orgs = engine.search("example", { minScore: 0, filter: { kind: "organization" } });
    expect(orgs.results.length).toBeGreaterThan(0);
    expect(orgs.results.every((r) => r.entity.kind === "organization")).toBe(true);
    expect(orgs.results.every((r) => r.score === scoreOf(r.entity.id))).toBe(true);
    expect(orgs.total).toBe(orgs.results.length);
    expect(orgs.unfilteredTotal).toBe(all.total);
    expect(all.unfilteredTotal).toBe(all.total);

    expect(ids({ filter: { program: "IRAN" } })).toEqual(
      all.results.filter((r) => r.entity.programs.includes("IRAN")).map((r) => r.entity.id),
    );
    expect(ids({ filter: { country: "AE" } })).toEqual(["ofac-sdn:1002"]);
    // Filters combine; an unknown value matches nothing.
    expect(ids({ filter: { kind: "vessel", country: "PA" } })).toEqual(["ofac-sdn:1003"]);
    expect(ids({ filter: { kind: "person", country: "PA" } })).toEqual([]);
    expect(ids({ filter: { program: "NO-SUCH-PROGRAM" } })).toEqual([]);
    expect(ids({ filter: { country: "A" } })).toEqual([]);
  });

  it("never throws on odd input", () => {
    for (const q of ["", "   ", "((", '"a" AND NOT b', "*", "\\", "🙂"]) {
      expect(() => engine.search(q)).not.toThrow();
    }
    expect(engine.search("((").results).toEqual([]);
  });

  it("searches names only until tier 2 is loaded", () => {
    const { data } = buildIndexData([dataset]);
    const names = new SearchEngine();
    names.loadTier1(structuredClone(data.summary), JSON.stringify(data.names));
    expect(names.tier2Ready).toBe(false);
    const r = names.search("A1234567");
    expect(r.searched).toEqual({ names: true, details: false });
    expect(r.results).toEqual([]);
    expect(names.search("johnathan sample").results[0]?.entity.id).toBe("ofac-sdn:1001");
  });

  it("reports transliteration groups a query still needs", () => {
    const { data } = buildIndexData([dataset]);
    const bare = new SearchEngine();
    bare.loadTier1(structuredClone(data.summary), JSON.stringify(data.names));
    expect(bare.missingTranslit("putin")).toEqual([]);
    expect(bare.missingTranslit("Путин 習")).toEqual(["alphabetic", "cjk"]);
    expect(bare.search("Путин").missingTranslit).toEqual(["alphabetic"]);
    bare.addTranslit("alphabetic", data.translit.alphabetic ?? {});
    expect(bare.missingTranslit("Путин")).toEqual([]);
  });

  it("refuses an index in another format", () => {
    const { data } = buildIndexData([dataset]);
    expect(() =>
      new SearchEngine().loadTier1({ ...data.summary, format: 999 }, JSON.stringify(data.names)),
    ).toThrow(/format/);
  });
});
