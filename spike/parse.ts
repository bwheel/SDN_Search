// SPIKE: throwaway streaming parser for SDN_ENHANCED.XML.
// Phase 1 replaces this with pipeline/datasets/ofac-sdn/parse.ts.
//
// Streams the XML with saxes and builds a tiny in-memory tree for one
// <referenceValue> or <entity> at a time, so memory stays flat.
//
// Usage: node spike/parse.ts [in.xml] [out.ndjson]

import { createReadStream, createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SaxesParser } from "saxes";

const input = process.argv[2] ?? "data/raw/SDN_ENHANCED.XML";
const output = process.argv[3] ?? "data/spike/entities.ndjson";

type Node = { tag: string; attrs: Record<string, string>; kids: Node[]; text: string };

const kid = (n: Node | undefined, tag: string) => n?.kids.find((k) => k.tag === tag);
const kids = (n: Node | undefined, tag: string) => n?.kids.filter((k) => k.tag === tag) ?? [];
const txt = (n: Node | undefined, tag: string) => kid(n, tag)?.text.trim() ?? "";

export type SpikeEntity = {
  sourceId: string;
  kind: "person" | "organization" | "vessel" | "aircraft";
  name: string;
  names: { full: string; type: string; weak: boolean; script: string }[];
  programs: string[];
  listedOn?: string;
  countries: string[];
  addresses: { full: string; country?: string }[];
  identifiers: { type: string; number: string; country?: string }[];
  facts: { type: string; value: string }[];
  relationships: { type: string; targetId: string; targetName: string }[];
  remarks?: string;
};

const KIND: Record<string, SpikeEntity["kind"]> = {
  Individual: "person",
  Entity: "organization",
  Vessel: "vessel",
  Aircraft: "aircraft",
};
const ALIAS: Record<string, string> = { "A.K.A.": "aka", "F.K.A.": "fka", "N.K.A.": "nka" };

const countryIso = new Map<string, string>(); // refId → ISO code

function mapEntity(e: Node): SpikeEntity {
  const info = kid(e, "generalInfo");
  const countries = new Set<string>();
  const iso = (n: Node | undefined) => {
    const code = n?.attrs.refId ? countryIso.get(n.attrs.refId) : undefined;
    if (code) countries.add(code);
    return code;
  };

  const names: SpikeEntity["names"] = [];
  let primary = "";
  for (const n of kids(kid(e, "names"), "name")) {
    const isPrimary = txt(n, "isPrimary") === "true";
    const type = isPrimary ? "primary" : (ALIAS[txt(n, "aliasType")] ?? "aka");
    const weak = txt(n, "isLowQuality") === "true";
    for (const t of kids(kid(n, "translations"), "translation")) {
      const full = txt(t, "formattedFullName");
      if (!full) continue;
      names.push({ full, type, weak, script: txt(t, "script") });
      if (isPrimary && txt(t, "isPrimary") === "true") primary = full;
    }
  }

  const addresses = kids(kid(e, "addresses"), "address").map((a) => {
    const t = kids(kid(a, "translations"), "translation")[0];
    const parts = kids(kid(t, "addressParts"), "addressPart").map((p) => txt(p, "value"));
    const country = kid(a, "country");
    iso(country);
    const full = [...parts, country?.text.trim()].filter(Boolean).join(", ");
    return {
      full,
      country: country?.attrs.refId ? countryIso.get(country.attrs.refId) : undefined,
    };
  });

  const identifiers = kids(kid(e, "identityDocuments"), "identityDocument").map((d) => ({
    type: txt(d, "type"),
    number: txt(d, "documentNumber"),
    country: kid(d, "issuingCountry")?.attrs.refId
      ? countryIso.get(kid(d, "issuingCountry")?.attrs.refId ?? "")
      : undefined,
  }));

  const facts = kids(kid(e, "features"), "feature").map((f) => {
    const ref = txt(f, "valueRefId");
    if (ref && countryIso.has(ref)) countries.add(countryIso.get(ref) as string);
    return { type: txt(f, "type"), value: txt(f, "value") };
  });

  return {
    sourceId: e.attrs.id ?? "",
    kind: KIND[txt(info, "entityType")] ?? "organization",
    name: primary || names[0]?.full || "",
    names,
    programs: kids(kid(e, "sanctionsPrograms"), "sanctionsProgram").map((p) => p.text.trim()),
    listedOn: kid(kid(e, "sanctionsLists"), "sanctionsList")?.attrs.datePublished,
    countries: [...countries].sort(),
    addresses,
    identifiers,
    facts,
    relationships: kids(kid(e, "relationships"), "relationship").map((r) => ({
      type: txt(r, "type"),
      targetId: kid(r, "relatedEntity")?.attrs.entityId ?? "",
      targetName: txt(r, "relatedEntity"),
    })),
    remarks: txt(info, "remarks") || undefined,
  };
}

async function main() {
  const started = performance.now();
  mkdirSync(dirname(output), { recursive: true });
  const out = createWriteStream(output);
  const parser = new SaxesParser();
  const stack: Node[] = [];
  let count = 0;
  let dataAsOf = "";
  let inDataAsOf = false;
  let peakRss = 0;

  parser.on("opentag", (tag) => {
    if (tag.name === "dataAsOf") inDataAsOf = true;
    if (stack.length === 0 && tag.name !== "entity" && tag.name !== "referenceValue") return;
    const node: Node = {
      tag: tag.name,
      attrs: tag.attributes as Record<string, string>,
      kids: [],
      text: "",
    };
    stack.at(-1)?.kids.push(node);
    stack.push(node);
  });
  parser.on("text", (t) => {
    if (inDataAsOf) dataAsOf += t;
    const top = stack.at(-1);
    if (top) top.text += t;
  });
  parser.on("closetag", (tag) => {
    if (tag.name === "dataAsOf") inDataAsOf = false;
    if (stack.length === 0) return;
    const node = stack.pop() as Node;
    if (stack.length > 0) return;
    if (node.tag === "referenceValue" && txt(node, "type") === "COUNTRY") {
      const code = txt(node, "isoCode");
      if (node.attrs.refId && code) countryIso.set(node.attrs.refId, code);
    } else if (node.tag === "entity") {
      out.write(`${JSON.stringify(mapEntity(node))}\n`);
      count++;
      if (count % 2000 === 0) peakRss = Math.max(peakRss, process.memoryUsage().rss);
    }
  });

  for await (const chunk of createReadStream(input, { encoding: "utf8" })) {
    parser.write(chunk as string);
  }
  parser.close();
  await new Promise<void>((resolve) => out.end(resolve));
  peakRss = Math.max(peakRss, process.memoryUsage().rss);

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(
    JSON.stringify({
      dataAsOf: dataAsOf.trim(),
      entities: count,
      countries: countryIso.size,
      seconds,
      peakRssMB: Math.round(peakRss / 2 ** 20),
    }),
  );
}

await main();
