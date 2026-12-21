import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ofacSdn } from "../../../pipeline/datasets/ofac-sdn/adapter.ts";
import { buildCsvs, entitiesJson, exportDataset } from "../../../pipeline/exports.ts";
import { buildFixture } from "../../../pipeline/fixture.ts";
import { csvField, csvFiles, csvRecord } from "../../../src/lib/downloads.ts";
import { parseFixture, tempDir } from "../helpers.ts";

/** Minimal RFC 4180 reader, enough to round-trip what csvRecord writes. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += ch;
  }
  return rows;
}

describe("CSV encoding", () => {
  it.each([
    ["plain", "plain"],
    ["a,b", '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ["two\nlines", '"two\nlines"'],
    [" padded", '" padded"'],
    [true, "true"],
    [0, "0"],
    [undefined, ""],
  ])("%j → %j", (value, expected) => {
    expect(csvField(value)).toBe(expected);
  });

  it("ends records with CRLF", () => {
    expect(csvRecord(["a", "b,c"])).toBe('a,"b,c"\r\n');
  });
});

describe("buildCsvs", () => {
  const ALL = [
    "person",
    "organization",
    "vessel",
    "aircraft",
    "native-script",
    "weak-alias",
    "date-ranges",
    "missing-fields",
  ];

  it("writes the six files with the spec's headers and one row per item", async () => {
    const { entities } = await parseFixture(ALL);
    const csvs = buildCsvs(entities, ofacSdn.officialRecordUrl);
    expect(csvs.map((c) => c.file)).toEqual([
      "entities.csv",
      "names.csv",
      "addresses.csv",
      "identifiers.csv",
      "facts.csv",
      "relationships.csv",
    ]);
    const specs = csvFiles(ofacSdn.officialRecordUrl);
    const expectedRows = {
      "entities.csv": entities.length,
      "names.csv": entities.flatMap((e) => e.names).length,
      "addresses.csv": entities.flatMap((e) => e.addresses).length,
      "identifiers.csv": entities.flatMap((e) => e.identifiers).length,
      "facts.csv": entities.flatMap((e) => e.facts).length,
      "relationships.csv": entities.flatMap((e) => e.relationships).length,
    };
    for (const [i, csv] of csvs.entries()) {
      const rows = readCsv(csv.text);
      expect(rows[0]).toEqual(specs[i]?.columns.map((c) => c.name));
      expect(rows.length - 1).toBe(expectedRows[csv.file as keyof typeof expectedRows]);
      expect(csv.rows).toBe(rows.length - 1);
      expect(rows.every((r) => r.length === rows[0]?.length)).toBe(true);
    }
  });

  it("round-trips quotes, commas and native scripts", async () => {
    const { entities } = await parseFixture(["organization", "native-script"]);
    const csvs = buildCsvs(entities, ofacSdn.officialRecordUrl);
    const addresses = readCsv(csvs.find((c) => c.file === "addresses.csv")?.text ?? "");
    expect(addresses).toContainEqual([
      "ofac-sdn:1002",
      '7 Sample Lane, Office "B", Moscow, Moscow Oblast, 123456, Russia',
      '7 Sample Lane, Office "B"',
      "Moscow",
      "Moscow Oblast",
      "123456",
      "RU",
      "",
    ]);
    const names = readCsv(csvs.find((c) => c.file === "names.csv")?.text ?? "");
    expect(names.map((r) => r[2])).toContain("ОБРАЗЦОВ, Павел Иванович");
    const entityRows = readCsv(csvs.find((c) => c.file === "entities.csv")?.text ?? "");
    expect(entityRows[1]?.slice(0, 6)).toEqual([
      "ofac-sdn:1002",
      "ofac-sdn",
      "1002",
      "organization",
      "EXAMPLE TRADING COMPANY LLC",
      "IRAN",
    ]);
    expect(entityRows[1]?.at(-1)).toBe(
      "https://sanctionssearch.ofac.treas.gov/Details.aspx?id=1002",
    );
  });

  it("writes facts with their date ranges", async () => {
    const { entities } = await parseFixture(["date-ranges"]);
    const facts = readCsv(buildCsvs(entities, ofacSdn.officialRecordUrl)[4]?.text ?? "");
    expect(facts[1]).toEqual([
      "ofac-sdn:1007",
      "Birth date",
      "1955 to 1957",
      "1955-01-01",
      "1957-12-31",
      "false",
      "",
    ]);
  });
});

describe("entitiesJson", () => {
  it("is a JSON array of the entities", async () => {
    const { entities } = await parseFixture(["person", "vessel"]);
    expect(JSON.parse(entitiesJson(entities))).toEqual(entities);
    expect(JSON.parse(entitiesJson([]))).toEqual([]);
  });
});

describe("exportDataset", () => {
  it("writes entities.json, six CSVs and meta.json from a snapshot", async () => {
    const dir = await tempDir();
    const snapshot = join(dir, "snapshot");
    await buildFixture(snapshot, [ofacSdn]);
    const out = join(dir, "exports");
    const result = await exportDataset(
      snapshot,
      ofacSdn,
      out,
      () => new Date("2026-12-05T00:00:00Z"),
    );
    expect(result.files.map((f) => f.file)).toEqual([
      "entities.json",
      "entities.csv",
      "names.csv",
      "addresses.csv",
      "identifiers.csv",
      "facts.csv",
      "relationships.csv",
      "meta.json",
    ]);
    const meta = JSON.parse(await readFile(join(out, "ofac-sdn", "meta.json"), "utf8"));
    expect(meta).toMatchObject({
      dataset: "ofac-sdn",
      title: ofacSdn.title,
      dataAsOf: "2026-12-04",
      entityCount: 69,
      generatedAt: "2026-12-05T00:00:00.000Z",
    });
    expect(meta.files).toHaveLength(7);
    const json = JSON.parse(await readFile(join(out, "ofac-sdn", "entities.json"), "utf8"));
    expect(json).toHaveLength(69);
  });

  it("fails clearly when there is no snapshot", async () => {
    const dir = await tempDir();
    await expect(exportDataset(dir, ofacSdn, join(dir, "out"))).rejects.toThrow("no snapshot");
  });
});
