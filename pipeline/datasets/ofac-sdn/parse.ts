// Streaming parser for OFAC's SDN_ENHANCED.XML → common Entity objects.
//
// The file is read with saxes and only one <referenceValue>, <featureType> or
// <entity> subtree is in memory at a time. Reference values come before the
// entities in the file, so country codes are known by the time they are used.

import { createReadStream } from "node:fs";
import {
  type CountryCode,
  countryName,
  isCountryCode,
  toCountryCode,
} from "../../../src/lib/countries.ts";
import { normalizeIdentifier } from "../../../src/lib/normalize.ts";
import type {
  Address,
  DateRange,
  Entity,
  Fact,
  Identifier,
  Name,
  NameParts,
  Relationship,
} from "../../../src/lib/schema.ts";
import { all, kid, streamSubtrees, textOf, txt, type XmlNode } from "../../lib/xml.ts";
import type { ParseInfo, ParseResult } from "../types.ts";
import {
  ADDRESS_PART,
  type AddressField,
  ALIAS_TYPE,
  ENTITY_KIND,
  FALSE_FLAG,
  featureMapping,
  NAME_PART,
  NO_COUNTRY,
  SCRIPT,
} from "./mappings.ts";

export const DATASET_ID = "ofac-sdn";

const PATH = {
  dataAsOf: "sanctionsData/publicationInfo/dataAsOf",
  referenceValue: "sanctionsData/referenceValues/referenceValue",
  featureType: "sanctionsData/featureTypes/featureType",
  entity: "sanctionsData/entities/entity",
} as const;
const PATHS = new Set<string>(Object.values(PATH));

type Country = { label: string; code?: CountryCode };

/** State shared across one parse: reference tables, counters and warnings. */
class Context {
  readonly countries = new Map<string, Country>();
  readonly stats: Record<string, number> = {
    entities: 0,
    names: 0,
    nameTranslations: 0,
    addresses: 0,
    addressTranslations: 0,
    emptyAddresses: 0,
    identityDocuments: 0,
    features: 0,
    relationships: 0,
    countryReferenceValues: 0,
  };
  private readonly issues = new Map<string, number>();

  count(stat: string, by = 1) {
    this.stats[stat] = (this.stats[stat] ?? 0) + by;
  }

  /** Record a warning; repeats are counted rather than listed. */
  warn(message: string) {
    this.issues.set(message, (this.issues.get(message) ?? 0) + 1);
  }

  warnings(): string[] {
    return [...this.issues].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m)).sort();
  }

  addReferenceValue(node: XmlNode) {
    if (txt(node, "type") !== "COUNTRY") return;
    this.count("countryReferenceValues");
    const label = txt(node, "value");
    const iso = txt(node, "isoCode").toUpperCase();
    const code = isCountryCode(iso) ? iso : toCountryCode(label);
    if (!code && !NO_COUNTRY.has(label.toLowerCase())) {
      this.warn(`country "${label}" has no ISO 3166 code`);
    }
    const refId = node.attrs.refId;
    if (refId) this.countries.set(refId, code ? { label, code } : { label });
  }

  /** Country of an element like <country refId="…">Cuba</country>. */
  country(el: XmlNode | undefined): Country | undefined {
    return el ? this.countryByRef(el.attrs.refId, textOf(el)) : undefined;
  }

  /** Country by reference-value id, falling back to its label. */
  countryByRef(refId: string | undefined, label: string): Country | undefined {
    const byRef = refId ? this.countries.get(refId) : undefined;
    if (byRef) return byRef;
    if (!label) return undefined;
    const code = toCountryCode(label);
    return code ? { label, code } : { label };
  }
}

/** Display form of a country: our name if it has a code, else the source label. */
function countryDisplay(c: Country | undefined): string {
  if (!c) return "";
  if (c.code) return countryName(c.code);
  return NO_COUNTRY.has(c.label.toLowerCase()) ? "" : c.label;
}

/** Primary elements first, then by numeric id: a stable order across releases. */
function byPrimaryThenId(a: XmlNode, b: XmlNode): number {
  const pa = txt(a, "isPrimary") === "true" ? 0 : 1;
  const pb = txt(b, "isPrimary") === "true" ? 0 : 1;
  return pa - pb || byId(a, b);
}

function byId(a: XmlNode, b: XmlNode): number {
  return Number(a.attrs.id ?? 0) - Number(b.attrs.id ?? 0);
}

const sortedUnique = <T extends string>(values: T[]): T[] =>
  [...new Set(values.filter(Boolean))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** <valueDate>, <issueDate> etc. → { from, to, approximate }. */
function mapDate(d: XmlNode | undefined): DateRange | undefined {
  if (!d) return undefined;
  const from = txt(d, "fromDateBegin") || txt(d, "fromDateEnd");
  if (!ISO_DATE.test(from)) return undefined;
  const to = txt(d, "toDateEnd") || txt(d, "toDateBegin") || txt(d, "fromDateEnd") || from;
  return {
    from,
    to: ISO_DATE.test(to) ? to : from,
    approximate: txt(d, "isApproximate") === "true",
  };
}

function mapNames(e: XmlNode, ctx: Context): Name[] {
  const names: Name[] = [];
  for (const n of all(e, "names/name").sort(byPrimaryThenId)) {
    ctx.count("names");
    const isPrimary = txt(n, "isPrimary") === "true";
    const aliasLabel = txt(n, "aliasType");
    let type: Name["type"] = "primary";
    if (!isPrimary) {
      const alias = ALIAS_TYPE[aliasLabel];
      if (!alias) ctx.warn(`unknown alias type "${aliasLabel}" (treated as A.K.A.)`);
      type = alias ?? "aka";
    }
    const weak = txt(n, "isLowQuality") === "true";

    for (const t of all(n, "translations/translation").sort(byPrimaryThenId)) {
      ctx.count("nameTranslations");
      const parts: NameParts = {};
      for (const p of all(t, "nameParts/namePart")) {
        const label = txt(p, "type");
        const value = txt(p, "value");
        const key = NAME_PART[label];
        if (key === undefined) ctx.warn(`unknown name part type "${label}"`);
        if (!key || !value) continue;
        parts[key] = parts[key] ? `${parts[key]} ${value}` : value;
      }
      const full =
        txt(t, "formattedFullName") ||
        [txt(t, "formattedLastName"), txt(t, "formattedFirstName")].filter(Boolean).join(", ") ||
        Object.values(parts).join(" ");
      if (!full) {
        ctx.warn("name translation with no text skipped");
        continue;
      }
      const scriptLabel = txt(t, "script");
      const script = SCRIPT[scriptLabel];
      if (scriptLabel && !script) ctx.warn(`unknown script "${scriptLabel}"`);

      const name: Name = { full, type, weak };
      if (Object.keys(parts).length > 0) name.parts = parts;
      if (script) name.script = script;
      names.push(name);
    }
  }
  return names;
}

function mapAddresses(e: XmlNode, ctx: Context, countries: Set<CountryCode>): Address[] {
  const addresses: Address[] = [];
  for (const a of all(e, "addresses/address").sort(byId)) {
    ctx.count("addresses");
    const country = ctx.country(kid(a, "country"));
    if (country?.code) countries.add(country.code);
    else if (country && !NO_COUNTRY.has(country.label.toLowerCase())) {
      ctx.warn(`address country "${country.label}" has no ISO 3166 code`);
    }
    const display = countryDisplay(country);

    const rendered = all(a, "translations/translation")
      .sort(byPrimaryThenId)
      .map((t) => {
        ctx.count("addressTranslations");
        const fields: Partial<Record<AddressField, string[]>> = {};
        for (const p of all(t, "addressParts/addressPart")) {
          const label = txt(p, "type");
          const value = txt(p, "value");
          const field = ADDRESS_PART[label];
          if (!field) ctx.warn(`unknown address part type "${label}"`);
          if (!field || !value) continue;
          fields[field] = [...(fields[field] ?? []), value];
        }
        const joined = {
          street: fields.street?.join(", "),
          city: fields.city?.join(", "),
          region: fields.region?.join(", "),
          postalCode: fields.postalCode?.join(" "),
        };
        const full = [joined.street, joined.city, joined.region, joined.postalCode, display]
          .filter(Boolean)
          .join(", ");
        return { ...joined, full };
      });

    const primary = rendered[0] ?? { full: display };
    if (!primary.full) {
      ctx.count("emptyAddresses");
      continue;
    }
    const address: Address = { full: primary.full };
    if ("street" in primary && primary.street) address.street = primary.street;
    if ("city" in primary && primary.city) address.city = primary.city;
    if ("region" in primary && primary.region) address.region = primary.region;
    if ("postalCode" in primary && primary.postalCode) address.postalCode = primary.postalCode;
    if (country?.code) address.country = country.code;
    const others = [...new Set(rendered.slice(1).map((r) => r.full))].filter(
      (f) => f && f !== primary.full,
    );
    if (others.length > 0) address.translations = others;
    addresses.push(address);
  }
  return addresses;
}

function mapFeatures(
  e: XmlNode,
  ctx: Context,
  countries: Set<CountryCode>,
): { facts: Fact[]; identifiers: Identifier[] } {
  const facts: Fact[] = [];
  const identifiers: Identifier[] = [];

  const title = txt(e, "generalInfo/title");
  if (title) facts.push({ type: "Title", value: title });

  for (const f of all(e, "features/feature").sort(byId)) {
    ctx.count("features");
    const label = txt(f, "type");
    const { mapping, known } = featureMapping(label);
    if (!known) ctx.warn(`unmapped feature type "${label}" (kept as a fact)`);
    let value = txt(f, "value");
    const note = txt(f, "comments");

    if (mapping.as === "identifier") {
      const numberNormalized = normalizeIdentifier(value);
      if (!numberNormalized) {
        ctx.warn(`"${label}" with no usable number skipped`);
        continue;
      }
      const ident: Identifier = { type: mapping.type, number: value, numberNormalized };
      if (note) ident.note = note;
      identifiers.push(ident);
      continue;
    }

    let code: CountryCode | undefined;
    if (mapping.country === "ref") {
      code = ctx.countryByRef(txt(f, "valueRefId"), value)?.code;
      if (code) value = countryName(code);
    } else if (mapping.country === "text" && !FALSE_FLAG.test(value)) {
      code = toCountryCode(value);
      if (!code && value && !NO_COUNTRY.has(value.toLowerCase())) {
        ctx.warn(`"${label}" value "${value}" has no ISO 3166 code`);
      }
    }
    if (code) countries.add(code);
    if (!value) {
      ctx.warn(`"${label}" with no value skipped`);
      continue;
    }
    const fact: Fact = { type: mapping.type, value };
    const date = mapDate(kid(f, "valueDate"));
    if (date) fact.date = date;
    if (note) fact.note = note;
    facts.push(fact);
  }
  return { facts, identifiers };
}

function mapIdentityDocuments(e: XmlNode, ctx: Context): Identifier[] {
  const out: Identifier[] = [];
  for (const d of all(e, "identityDocuments/identityDocument").sort(byId)) {
    ctx.count("identityDocuments");
    const type = txt(d, "type") || "Identity document";
    const number = txt(d, "documentNumber");
    const numberNormalized = normalizeIdentifier(number);
    if (!numberNormalized) {
      ctx.warn("identity document with no number skipped");
      continue;
    }
    const ident: Identifier = { type, number, numberNormalized };
    const country = ctx.country(kid(d, "issuingCountry"));
    if (country?.code) ident.country = country.code;
    const issued = mapDate(kid(d, "issueDate"))?.from;
    if (issued) ident.issued = issued;
    const expires = mapDate(kid(d, "expirationDate"))?.from;
    if (expires) ident.expires = expires;

    const notes: string[] = [];
    if (txt(d, "isValid") === "false") notes.push("Marked not valid by the source");
    const authority = txt(d, "issuingAuthority");
    if (authority) notes.push(`Issued by ${authority}`);
    const location = txt(d, "issuingLocation");
    if (location) notes.push(`Issued in ${location}`);
    if (country && !country.code && countryDisplay(country)) {
      notes.push(`Issuing country: ${country.label}`);
    }
    const comments = txt(d, "comments");
    if (comments) notes.push(comments);
    if (notes.length > 0) ident.note = notes.join("; ");
    out.push(ident);
  }
  return out;
}

function mapRelationships(e: XmlNode, ctx: Context): Relationship[] {
  const out: Relationship[] = [];
  for (const r of all(e, "relationships/relationship").sort(byId)) {
    ctx.count("relationships");
    const related = kid(r, "relatedEntity");
    const targetSourceId = related?.attrs.entityId;
    const targetName = textOf(related);
    if (!targetSourceId || !targetName) {
      ctx.warn("relationship with no target id or name skipped");
      continue;
    }
    out.push({
      type: txt(r, "type") || "Related to",
      targetId: `${DATASET_ID}:${targetSourceId}`,
      targetName,
    });
  }
  return out;
}

/** Map one <entity> subtree. Throws on input that cannot be mapped at all. */
function mapEntity(e: XmlNode, ctx: Context): Entity {
  ctx.count("entities");
  const sourceId = e.attrs.id ?? "";
  if (!sourceId) throw new Error("<entity> without an id attribute");
  const kindLabel = txt(e, "generalInfo/entityType");
  const kind = ENTITY_KIND[kindLabel];
  if (!kind) throw new Error(`entity ${sourceId}: unknown entity type "${kindLabel}"`);

  const countries = new Set<CountryCode>();
  const names = mapNames(e, ctx);
  const addresses = mapAddresses(e, ctx, countries);
  const { facts, identifiers: featureIds } = mapFeatures(e, ctx, countries);
  const identifiers = [...mapIdentityDocuments(e, ctx), ...featureIds];

  const lists = all(e, "sanctionsLists/sanctionsList");
  const sdnList = lists.find((l) => textOf(l) === "SDN List") ?? lists[0];
  const listedOn = sdnList?.attrs.datePublished;
  if (listedOn && !ISO_DATE.test(listedOn)) {
    ctx.warn(`unreadable datePublished "${listedOn}" ignored`);
  }

  const entity: Entity = {
    id: `${DATASET_ID}:${sourceId}`,
    dataset: DATASET_ID,
    sourceId,
    kind,
    name: names.find((n) => n.type === "primary")?.full ?? "",
    names,
    programs: sortedUnique(all(e, "sanctionsPrograms/sanctionsProgram").map(textOf)),
    sanctionTypes: sortedUnique(all(e, "sanctionsTypes/sanctionsType").map(textOf)),
    legalAuthorities: sortedUnique(all(e, "legalAuthorities/legalAuthority").map(textOf)),
    countries: sortedUnique([...countries]),
    addresses,
    identifiers,
    facts,
    relationships: mapRelationships(e, ctx),
  };
  if (listedOn && ISO_DATE.test(listedOn)) entity.listedOn = listedOn;
  const remarks = txt(e, "generalInfo/remarks");
  if (remarks) entity.remarks = remarks;
  return entity;
}

/** Parse Enhanced XML text chunks. */
export function parseOfacXml(chunks: AsyncIterable<string> | Iterable<string>): ParseResult {
  const ctx = new Context();
  let dataAsOf = "";
  let done = false;

  async function* entities(): AsyncGenerator<Entity> {
    for await (const { path, node } of streamSubtrees(chunks, PATHS)) {
      if (path === PATH.entity) yield mapEntity(node, ctx);
      else if (path === PATH.referenceValue) ctx.addReferenceValue(node);
      else if (path === PATH.dataAsOf) dataAsOf = textOf(node).slice(0, 10);
      else if (path === PATH.featureType) {
        const label = txt(node, "type");
        if (!featureMapping(label).known) {
          ctx.warn(`feature type "${label}" is declared but not mapped`);
        }
      }
    }
    done = true;
  }

  return {
    entities: entities(),
    info(): ParseInfo {
      if (!done) throw new Error("info() is only available after all entities are read");
      if (!ISO_DATE.test(dataAsOf)) {
        throw new Error(`missing or unreadable <dataAsOf> ("${dataAsOf}")`);
      }
      return { dataAsOf, stats: { ...ctx.stats }, warnings: ctx.warnings() };
    },
  };
}

/** Parse an Enhanced XML file from disk. */
export function parseOfacFile(path: string): ParseResult {
  return parseOfacXml(createReadStream(path, { encoding: "utf8", highWaterMark: 1 << 20 }));
}
