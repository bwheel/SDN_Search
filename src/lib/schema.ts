// The common entity schema (PLAN.md §5.2), shared by the data pipeline and the
// site. Every dataset adapter maps its source into these shapes, and every
// entity is validated against them before it is written.
//
// Key order in each object is the order fields are serialized in, which keeps
// entities.ndjson diffs readable: change it only on purpose.

import { z } from "zod";
import { isCountryCode } from "./countries.ts";

export const ENTITY_KINDS = ["person", "organization", "vessel", "aircraft"] as const;
export const NAME_TYPES = ["primary", "aka", "fka", "nka"] as const;
export const NAME_PART_TYPES = [
  "given",
  "middle",
  "family",
  "maiden",
  "patronymic",
  "matronymic",
  "nickname",
] as const;

export type EntityKind = (typeof ENTITY_KINDS)[number];
export type NameType = (typeof NAME_TYPES)[number];
export type NamePartType = (typeof NAME_PART_TYPES)[number];

/** A non-empty string with no leading or trailing whitespace. */
const text = z
  .string()
  .min(1)
  .refine((s) => s === s.trim(), "must not start or end with whitespace");

/** Calendar date, YYYY-MM-DD. */
export const IsoDate = z.iso.date();

/** A dataset id such as "ofac-sdn". */
export const DatasetId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** A source id that is safe in a URL path segment. */
export const SourceId = z.string().regex(/^[A-Za-z0-9._-]+$/);

/** "dataset:sourceId", globally unique. */
export const EntityId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*:[A-Za-z0-9._-]+$/);

export const CountryCode = z.string().refine(isCountryCode, "unknown country code");

/** ISO 15924 script code, e.g. "Latn", "Cyrl", "Arab". */
export const ScriptCode = z.string().regex(/^[A-Z][a-z]{3}$/);

export const NameParts = z.strictObject(
  Object.fromEntries(NAME_PART_TYPES.map((p) => [p, text.optional()])) as Record<
    NamePartType,
    z.ZodOptional<typeof text>
  >,
);

export const Name = z.strictObject({
  full: text,
  parts: NameParts.optional(),
  type: z.enum(NAME_TYPES),
  weak: z.boolean(),
  script: ScriptCode.optional(),
  lang: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/)
    .optional(),
});

export const Address = z.strictObject({
  full: text,
  street: text.optional(),
  city: text.optional(),
  region: text.optional(),
  postalCode: text.optional(),
  country: CountryCode.optional(),
  /** The same address written in other scripts, when the source gives them. */
  translations: z.array(text).optional(),
});

export const Identifier = z.strictObject({
  type: text,
  number: text,
  /** Exact-lookup form: see normalizeIdentifier(). */
  numberNormalized: text,
  country: CountryCode.optional(),
  issued: IsoDate.optional(),
  expires: IsoDate.optional(),
  note: text.optional(),
});

export const DateRange = z
  .strictObject({
    from: IsoDate,
    to: IsoDate,
    approximate: z.boolean(),
  })
  .refine((d) => d.from <= d.to, "from must not be after to");

export const Fact = z.strictObject({
  type: text,
  value: text,
  date: DateRange.optional(),
  /** The source's comment on this fact, e.g. "Alt. POB". */
  note: text.optional(),
});

export const Relationship = z.strictObject({
  type: text,
  targetId: EntityId,
  targetName: text,
});

export const Entity = z
  .strictObject({
    id: EntityId,
    dataset: DatasetId,
    sourceId: SourceId,
    kind: z.enum(ENTITY_KINDS),
    name: text,
    names: z.array(Name).min(1),
    programs: z.array(text),
    sanctionTypes: z.array(text),
    legalAuthorities: z.array(text),
    listedOn: IsoDate.optional(),
    countries: z.array(CountryCode),
    addresses: z.array(Address),
    identifiers: z.array(Identifier),
    facts: z.array(Fact),
    relationships: z.array(Relationship),
    remarks: text.optional(),
  })
  .superRefine((e, ctx) => {
    if (e.id !== `${e.dataset}:${e.sourceId}`) {
      ctx.addIssue({ code: "custom", path: ["id"], message: "id must be dataset:sourceId" });
    }
    if (!e.names.some((n) => n.type === "primary" && n.full === e.name)) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "name must be a primary name" });
    }
    const sorted = [...new Set(e.countries)].sort();
    if (sorted.join() !== e.countries.join()) {
      ctx.addIssue({ code: "custom", path: ["countries"], message: "must be sorted and unique" });
    }
  });

export type Name = z.infer<typeof Name>;
export type NameParts = z.infer<typeof NameParts>;
export type Address = z.infer<typeof Address>;
export type Identifier = z.infer<typeof Identifier>;
export type DateRange = z.infer<typeof DateRange>;
export type Fact = z.infer<typeof Fact>;
export type Relationship = z.infer<typeof Relationship>;
export type Entity = z.infer<typeof Entity>;

// ── Files in the data snapshot (PLAN.md §5.3) ─────────────────────────────

/** datasets/<id>/meta.json */
export const SourceMeta = z.strictObject({
  dataset: DatasetId,
  /** The publisher's "data as of" date for this snapshot. */
  dataAsOf: IsoDate,
  sourceUrl: z.url(),
  /** HTTP Last-Modified of the source, as the update check sees it. */
  lastModified: z.string().optional(),
  etag: z.string().optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().nonnegative(),
  entityCount: z.number().int().nonnegative(),
  kinds: z.strictObject(
    Object.fromEntries(ENTITY_KINDS.map((k) => [k, z.number().int().nonnegative()])) as Record<
      EntityKind,
      z.ZodNumber
    >,
  ),
  fetchedAt: z.iso.datetime({ offset: true }),
  lastChecked: z.iso.datetime({ offset: true }),
});
export type SourceMeta = z.infer<typeof SourceMeta>;

export const Tombstone = z.strictObject({
  id: EntityId,
  name: text,
  removedOn: IsoDate,
});
export type Tombstone = z.infer<typeof Tombstone>;

/** datasets/<id>/tombstones.json, sorted by id. */
export const Tombstones = z.array(Tombstone);

export const ChangeRef = z.strictObject({ id: EntityId, name: text });

export const ChangeSet = z.strictObject({
  dataAsOf: IsoDate,
  previousDataAsOf: IsoDate,
  added: z.array(ChangeRef),
  removed: z.array(ChangeRef),
  /** fields: the top-level Entity fields that changed. */
  modified: z.array(z.strictObject({ id: EntityId, name: text, fields: z.array(text) })),
});
export type ChangeSet = z.infer<typeof ChangeSet>;

/** changes/<date>.json: one change set per dataset that changed on that date. */
export const ChangeLog = z.strictObject({
  date: IsoDate,
  datasets: z.record(DatasetId, ChangeSet),
});
export type ChangeLog = z.infer<typeof ChangeLog>;
