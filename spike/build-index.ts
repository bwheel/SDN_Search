// SPIKE: prototype tiered search index (§6). Phase 2 replaces this with
// pipeline/build-index.ts.
//
// Tier 1 (loaded on page load):
//   names-index.json  MiniSearch over every name translation (+ ASCII
//                     transliteration of non-Latin names), one doc per name
//   summary.json      compact per-entity result summary + per-doc name table
// Tier 2 (loaded in the background):
//   ids.json          exact lookup: normalized ID number → entity indexes
//   places-index.json MiniSearch over addresses and remarks
//
// Usage: node spike/build-index.ts [entities.ndjson] [outDir]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import anyAscii from "any-ascii";
import MiniSearch from "minisearch";
import { hasNonLatin, normalize } from "./normalize.ts";
import type { SpikeEntity } from "./parse.ts";

const input = process.argv[2] ?? "data/spike/entities.ndjson";
const outDir = process.argv[3] ?? "data/spike/index";

// Must match spike/bench/core.js.
const msOptions = {
  fields: ["n"],
  idField: "id",
  tokenize: (s: string) => s.split(" "),
  processTerm: (t: string) => t || null,
};

const entities: SpikeEntity[] = readFileSync(input, "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));

const t0 = performance.now();

// ---------- Tier 1 ----------
const KIND = ["person", "organization", "vessel", "aircraft"];
const NAME_TYPE = ["primary", "aka", "fka", "nka"];
const programs = [...new Set(entities.flatMap((e) => e.programs))].sort();
const programIdx = new Map(programs.map((p, i) => [p, i]));

// summary.entities[i] = [sourceId, name, kind, programIdx[], "CC CC", listedOn]
const summaryEntities = entities.map((e) => [
  e.sourceId,
  e.name,
  KIND.indexOf(e.kind),
  e.programs.map((p) => programIdx.get(p)),
  e.countries.join(" "),
  e.listedOn ?? "",
]);

// summary.names[docId] = [entityIndex, nameType, weak(0/1), displayName]
const summaryNames: [number, number, number, string][] = [];
const nameDocs: { id: number; n: string }[] = [];
let translitCount = 0;
entities.forEach((e, ei) => {
  const seen = new Set<string>();
  for (const name of e.names) {
    let text = normalize(name.full);
    if (hasNonLatin(name.full)) {
      const ascii = normalize(anyAscii(name.full));
      if (ascii && ascii !== text) {
        text = `${text} ${ascii}`;
        translitCount++;
      }
    }
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const id = summaryNames.length;
    summaryNames.push([ei, NAME_TYPE.indexOf(name.type), name.weak ? 1 : 0, name.full]);
    nameDocs.push({ id, n: text });
  }
});

const namesIndex = new MiniSearch(msOptions);
namesIndex.addAll(nameDocs);

// ---------- Tier 2 ----------
const ids: Record<string, number[]> = {};
const ID_FACT =
  /Digital Currency Address|IMO|MMSI|SWIFT|BIC|Call Sign|Serial|Tail|Registration|Identification Number|Number/i;
entities.forEach((e, ei) => {
  const numbers = [
    ...e.identifiers.map((i) => i.number),
    ...e.facts.filter((f) => ID_FACT.test(f.type)).map((f) => f.value),
  ];
  for (const raw of numbers) {
    const key = raw.toUpperCase().replace(/[\s\-./]/g, "");
    if (key.length < 3) continue;
    ids[key] ??= [];
    const list = ids[key];
    if (!list.includes(ei)) list.push(ei);
  }
});

const placeDocs: { id: number; n: string }[] = [];
const placeOwner: [number, 0 | 1][] = []; // [entityIndex, 0=address 1=remarks]
entities.forEach((e, ei) => {
  for (const a of e.addresses) {
    const n = normalize(a.full);
    if (!n) continue;
    placeOwner.push([ei, 0]);
    placeDocs.push({ id: placeDocs.length, n });
  }
  if (e.remarks) {
    placeOwner.push([ei, 1]);
    placeDocs.push({ id: placeDocs.length, n: normalize(e.remarks) });
  }
});
const placesIndex = new MiniSearch(msOptions);
placesIndex.addAll(placeDocs);

const buildMs = performance.now() - t0;

// ---------- Write + measure ----------
mkdirSync(outDir, { recursive: true });
const files: Record<string, { tier: number; json: string }> = {
  "names-index.json": { tier: 1, json: JSON.stringify(namesIndex) },
  "summary.json": {
    tier: 1,
    json: JSON.stringify({
      programs,
      kinds: KIND,
      nameTypes: NAME_TYPE,
      entities: summaryEntities,
      names: summaryNames,
    }),
  },
  "ids.json": { tier: 2, json: JSON.stringify(ids) },
  "places-index.json": { tier: 2, json: JSON.stringify({ owner: placeOwner, index: placesIndex }) },
};

const kb = (n: number) => Math.round(n / 1024);
const rows: Record<string, number | string>[] = [];
const totals: Record<number, { raw: number; gz6: number; gz9: number; br: number }> = {};
for (const [name, { tier, json }] of Object.entries(files)) {
  const buf = Buffer.from(json);
  writeFileSync(join(outDir, name), buf);
  const gz6 = gzipSync(buf, { level: 6 });
  writeFileSync(join(outDir, `${name}.gz`), gz6);
  const sizes = {
    raw: buf.length,
    gz6: gz6.length,
    gz9: gzipSync(buf, { level: 9 }).length,
    br: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
  rows.push({
    file: name,
    tier,
    rawKB: kb(sizes.raw),
    gzip6KB: kb(sizes.gz6),
    gzip9KB: kb(sizes.gz9),
    brotliKB: kb(sizes.br),
  });
  totals[tier] ??= { raw: 0, gz6: 0, gz9: 0, br: 0 };
  const t = totals[tier];
  for (const k of ["raw", "gz6", "gz9", "br"] as const) t[k] += sizes[k];
}
for (const [tier, t] of Object.entries(totals)) {
  rows.push({
    file: `TOTAL tier ${tier}`,
    tier,
    rawKB: kb(t.raw),
    gzip6KB: kb(t.gz6),
    gzip9KB: kb(t.gz9),
    brotliKB: kb(t.br),
  });
}
console.table(rows);
console.log(
  JSON.stringify({
    entities: entities.length,
    nameDocs: nameDocs.length,
    translitNames: translitCount,
    nameTerms: namesIndex.termCount,
    idKeys: Object.keys(ids).length,
    placeDocs: placeDocs.length,
    buildSeconds: (buildMs / 1000).toFixed(1),
  }),
);
writeFileSync(join(outDir, "sizes.json"), JSON.stringify({ rows, totals }, null, 2));
