// The downloadable files per dataset (PLAN.md §5.5) and their columns. The
// pipeline writes them from this spec, and the Data page renders its field
// reference from the same spec, so the two never drift apart.

import type { Entity } from "./schema.ts";

export type CsvValue = string | number | boolean | undefined;

export interface CsvColumn<Row> {
  name: string;
  description: string;
  value: (row: Row) => CsvValue;
}

export interface CsvFile<Row> {
  file: string;
  description: string;
  rows: (e: Entity) => Row[];
  columns: CsvColumn<Row>[];
}

/** Separator for several values in one cell (programs, countries, …). */
export const MULTI_SEPARATOR = "; ";
const multi = (values: readonly string[]) => values.join(MULTI_SEPARATOR);

type WithEntity<T> = T & { entityId: string };
const withEntity =
  <T>(pick: (e: Entity) => readonly T[]) =>
  (e: Entity): WithEntity<T>[] =>
    pick(e).map((item) => ({ ...item, entityId: e.id }));

const entityIdColumn = {
  name: "entity_id",
  description: "The entity this row belongs to (id in entities.csv).",
  value: (r: { entityId: string }) => r.entityId,
};

/**
 * entities.csv takes the official record URL from the dataset adapter, so
 * it is built from a function of that.
 */
export function csvFiles(officialRecordUrl: (sourceId: string) => string) {
  const entities: CsvFile<Entity> = {
    file: "entities.csv",
    description: "One row per listed entity.",
    rows: (e) => [e],
    columns: [
      { name: "id", description: 'Unique id, "dataset:source id".', value: (e) => e.id },
      { name: "dataset", description: "Dataset id, e.g. ofac-sdn.", value: (e) => e.dataset },
      { name: "source_id", description: "The publisher's own id.", value: (e) => e.sourceId },
      {
        name: "kind",
        description: "person, organization, vessel or aircraft.",
        value: (e) => e.kind,
      },
      { name: "name", description: "Primary name.", value: (e) => e.name },
      {
        name: "programs",
        description: "Sanctions programs, separated by semicolons.",
        value: (e) => multi(e.programs),
      },
      {
        name: "sanction_types",
        description: "Sanction types, separated by semicolons.",
        value: (e) => multi(e.sanctionTypes),
      },
      {
        name: "legal_authorities",
        description: "Legal authorities, separated by semicolons.",
        value: (e) => multi(e.legalAuthorities),
      },
      {
        name: "listed_on",
        description: "Date first published on the list (YYYY-MM-DD).",
        value: (e) => e.listedOn,
      },
      {
        name: "countries",
        description:
          "ISO 3166 codes from addresses, nationality, citizenship and flags, separated by semicolons.",
        value: (e) => multi(e.countries),
      },
      { name: "remarks", description: "The publisher's remarks.", value: (e) => e.remarks },
      {
        name: "official_record_url",
        description: "The entity's record on the publisher's own site.",
        value: (e) => officialRecordUrl(e.sourceId),
      },
    ],
  };

  const names: CsvFile<WithEntity<Entity["names"][number]>> = {
    file: "names.csv",
    description: "Every name and alias, one row per name and script.",
    rows: withEntity((e) => e.names),
    columns: [
      entityIdColumn,
      {
        name: "type",
        description: "primary, aka (also known as), fka (formerly) or nka (now known as).",
        value: (n) => n.type,
      },
      { name: "full", description: "The full name as published.", value: (n) => n.full },
      {
        name: "weak",
        description: "true for a weak (low-quality) alias.",
        value: (n) => n.weak,
      },
      {
        name: "script",
        description: "ISO 15924 script code, e.g. Latn, Cyrl, Arab.",
        value: (n) => n.script,
      },
      { name: "given", description: "Given (first) name.", value: (n) => n.parts?.given },
      { name: "middle", description: "Middle name.", value: (n) => n.parts?.middle },
      { name: "family", description: "Family (last) name.", value: (n) => n.parts?.family },
      { name: "maiden", description: "Maiden name.", value: (n) => n.parts?.maiden },
      { name: "patronymic", description: "Patronymic.", value: (n) => n.parts?.patronymic },
      { name: "matronymic", description: "Matronymic.", value: (n) => n.parts?.matronymic },
      { name: "nickname", description: "Nickname.", value: (n) => n.parts?.nickname },
    ],
  };

  const addresses: CsvFile<WithEntity<Entity["addresses"][number]>> = {
    file: "addresses.csv",
    description: "Addresses and places.",
    rows: withEntity((e) => e.addresses),
    columns: [
      entityIdColumn,
      { name: "full", description: "The whole address on one line.", value: (a) => a.full },
      { name: "street", description: "Street address lines.", value: (a) => a.street },
      { name: "city", description: "City.", value: (a) => a.city },
      { name: "region", description: "State, province or region.", value: (a) => a.region },
      { name: "postal_code", description: "Postal code.", value: (a) => a.postalCode },
      { name: "country", description: "ISO 3166 country code.", value: (a) => a.country },
      {
        name: "translations",
        description: "The address in other scripts, separated by semicolons.",
        value: (a) => multi(a.translations ?? []),
      },
    ],
  };

  const identifiers: CsvFile<WithEntity<Entity["identifiers"][number]>> = {
    file: "identifiers.csv",
    description:
      "ID numbers: identity documents, registrations, vessel and aircraft numbers, wallets, SWIFT/BIC.",
    rows: withEntity((e) => e.identifiers),
    columns: [
      entityIdColumn,
      { name: "type", description: "Kind of identifier, e.g. Passport.", value: (i) => i.type },
      { name: "number", description: "The number as published.", value: (i) => i.number },
      {
        name: "number_normalized",
        description: "Upper case, with spaces and punctuation removed, for exact matching.",
        value: (i) => i.numberNormalized,
      },
      { name: "country", description: "Issuing country (ISO 3166).", value: (i) => i.country },
      { name: "issued", description: "Issue date (YYYY-MM-DD).", value: (i) => i.issued },
      { name: "expires", description: "Expiry date (YYYY-MM-DD).", value: (i) => i.expires },
      { name: "note", description: "Issuer, place of issue and comments.", value: (i) => i.note },
    ],
  };

  const facts: CsvFile<WithEntity<Entity["facts"][number]>> = {
    file: "facts.csv",
    description:
      "Other details: birth dates and places, nationality, gender, vessel and aircraft details, contact details, sanctions notes.",
    rows: withEntity((e) => e.facts),
    columns: [
      entityIdColumn,
      { name: "type", description: "What the fact is, e.g. Birth date.", value: (f) => f.type },
      { name: "value", description: "The value as published.", value: (f) => f.value },
      {
        name: "date_from",
        description: "For dates: earliest possible date (YYYY-MM-DD).",
        value: (f) => f.date?.from,
      },
      {
        name: "date_to",
        description: "For dates: latest possible date (YYYY-MM-DD).",
        value: (f) => f.date?.to,
      },
      {
        name: "date_approximate",
        description: 'For dates: true if the source marks it approximate ("circa").',
        value: (f) => f.date?.approximate,
      },
      { name: "note", description: "The source's comment.", value: (f) => f.note },
    ],
  };

  const relationships: CsvFile<WithEntity<Entity["relationships"][number]>> = {
    file: "relationships.csv",
    description: "Links between entities.",
    rows: withEntity((e) => e.relationships),
    columns: [
      entityIdColumn,
      {
        name: "type",
        description: "How the entity relates to the target, e.g. Owned or Controlled By.",
        value: (r) => r.type,
      },
      { name: "target_id", description: "The related entity's id.", value: (r) => r.targetId },
      {
        name: "target_name",
        description: "The related entity's name.",
        value: (r) => r.targetName,
      },
    ],
  };

  return [entities, names, addresses, identifiers, facts, relationships] as const;
}

/** One CSV field, quoted when needed (RFC 4180). */
export function csvField(value: CsvValue): string {
  if (value === undefined) return "";
  const s = String(value);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One CSV record with a CRLF line ending (RFC 4180). */
export const csvRecord = (values: readonly CsvValue[]): string =>
  `${values.map(csvField).join(",")}\r\n`;
