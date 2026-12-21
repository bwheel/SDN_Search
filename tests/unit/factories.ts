// Test data factories.

import type { Entity } from "../../src/lib/schema.ts";

/** A minimal valid entity for schema, diff and export tests. */
export function makeEntity(sourceId: string, overrides: Partial<Entity> = {}): Entity {
  const name = overrides.name ?? `ENTITY ${sourceId}`;
  return {
    id: `ofac-sdn:${sourceId}`,
    dataset: "ofac-sdn",
    sourceId,
    kind: "organization",
    name,
    names: [{ full: name, type: "primary", weak: false, script: "Latn" }],
    programs: ["SDGT"],
    sanctionTypes: ["Block"],
    legalAuthorities: [],
    listedOn: "2020-01-01",
    countries: [],
    addresses: [],
    identifiers: [],
    facts: [],
    relationships: [],
    ...overrides,
  };
}
