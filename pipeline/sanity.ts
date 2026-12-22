// Sanity checks that block a refresh (PLAN.md §5.4 step 5). They catch a
// broken or truncated source before it reaches the site. A manual run can
// override them with --force (workflow_dispatch input `force` in Phase 6).

import type { Entity, SourceMeta } from "../src/lib/schema.ts";
import type { EntityDiff } from "./diff.ts";

export interface SanityConfig {
  /** Fail if the entity count changes by more than this percentage. */
  maxCountChangePct: number;
  /** Fail if more than this percentage of entities are added, removed or modified. */
  maxChangedPct: number;
  /** Fail if more than this many entities lack a required field (see REQUIRED). */
  maxMissingRequired: number;
}

export const DEFAULT_SANITY: SanityConfig = {
  maxCountChangePct: 3,
  maxChangedPct: 10,
  maxMissingRequired: 20,
};

/**
 * Fields every entity should have even though the schema lets them be empty
 * (some sources may genuinely lack them). On the OFAC SDN list of 2026-12-18
 * no entity lacks any of them.
 */
export const REQUIRED = {
  programs: (e: Entity) => e.programs.length > 0,
  sanctionTypes: (e: Entity) => e.sanctionTypes.length > 0,
  listedOn: (e: Entity) => e.listedOn !== undefined,
} as const;

export interface SanityInput {
  /** Previous snapshot's meta and entity count; null for the first snapshot. */
  previous: { meta: SourceMeta; entityCount: number } | null;
  dataAsOf: string;
  entities: readonly Entity[];
  /** Diff against the previous snapshot; null for the first snapshot. */
  diff: EntityDiff | null;
}

export interface SanityCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface SanityResult {
  ok: boolean;
  checks: SanityCheck[];
}

const pct = (n: number) => `${n.toFixed(2)} %`;

export function runSanityChecks(input: SanityInput, config: SanityConfig): SanityResult {
  const checks: SanityCheck[] = [];
  const count = input.entities.length;

  checks.push({ name: "not empty", ok: count > 0, detail: `${count} entities` });

  const missing: Record<string, number> = {};
  let missingEntities = 0;
  for (const e of input.entities) {
    let any = false;
    for (const [field, has] of Object.entries(REQUIRED)) {
      if (!has(e)) {
        missing[field] = (missing[field] ?? 0) + 1;
        any = true;
      }
    }
    if (any) missingEntities++;
  }
  const missingDetail = Object.entries(missing)
    .map(([f, n]) => `${f}: ${n}`)
    .join(", ");
  checks.push({
    name: "required fields",
    ok: missingEntities <= config.maxMissingRequired,
    detail: `${missingEntities} entities missing a required field (limit ${config.maxMissingRequired})${missingDetail ? `; ${missingDetail}` : ""}`,
  });

  const prev = input.previous;
  if (prev) {
    checks.push({
      name: "dataAsOf not older",
      ok: input.dataAsOf >= prev.meta.dataAsOf,
      detail: `${prev.meta.dataAsOf} → ${input.dataAsOf}`,
    });

    const change =
      prev.entityCount === 0 ? 100 : (Math.abs(count - prev.entityCount) / prev.entityCount) * 100;
    checks.push({
      name: "entity count change",
      ok: change <= config.maxCountChangePct,
      detail: `${prev.entityCount} → ${count} (${pct(change)}, limit ${pct(config.maxCountChangePct)})`,
    });

    if (input.diff) {
      const changed =
        input.diff.added.length + input.diff.removed.length + input.diff.modified.length;
      const base = Math.max(prev.entityCount, 1);
      const share = (changed / base) * 100;
      checks.push({
        name: "share of entities changed",
        ok: share <= config.maxChangedPct,
        detail: `${changed} of ${prev.entityCount} (${pct(share)}, limit ${pct(config.maxChangedPct)})`,
      });
    }
  }

  return { ok: checks.every((c) => c.ok), checks };
}
