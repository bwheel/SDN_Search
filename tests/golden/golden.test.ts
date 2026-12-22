// The golden search gate (PLAN.md §6, §10): recall and precision on real
// OFAC data at the default threshold must not fall below the floors below.
// Needs a real snapshot; with only the fictional fixture it is skipped.
//
// Snapshot: $SSS_GOLDEN_DATA_DIR (CI: the `data` branch), else the build's
// (resolveSnapshotDir()).
// Tune with `pnpm golden`, which prints the full report.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildIndexData, readDatasets } from "../../pipeline/build-index.ts";
import { resolveSnapshotDir } from "../../pipeline/paths.ts";
import { DEFAULT_MIN_SCORE } from "../../src/lib/score.ts";
import type { SearchEngine } from "../../src/search/engine.ts";
import { engineFromData } from "./engine.ts";
import { type GoldenRun, goldenMetrics, runGolden } from "./evaluate.ts";
import { GOLDEN, type GoldenQuery } from "./queries.ts";

/** Floors at DEFAULT_MIN_SCORE. Measured on 2026-12-18 data: recall 99.2 %, precision 95.5 %. */
const MIN_RECALL = 0.97;
const MIN_PRECISION = 0.9;

const snapshotDir = process.env.SSS_GOLDEN_DATA_DIR ?? resolveSnapshotDir();
const datasets = existsSync(join(snapshotDir, "datasets")) ? await readDatasets(snapshotDir) : [];
const listed = new Set(datasets.flatMap((d) => d.entities.map((e) => e.id)));
const expected = GOLDEN.flatMap((q) => q.expect);
/** Real data, not the fictional fixture: most golden entities are on it. */
const isReal = expected.filter((id) => listed.has(id)).length > expected.length / 2;

// CI sets $SSS_GOLDEN_DATA_DIR to a checkout of the `data` branch (PLAN.md
// §15.6.9); there the gate must run, never skip because the checkout is wrong.
it.runIf(process.env.SSS_GOLDEN_DATA_DIR)("$SSS_GOLDEN_DATA_DIR holds real data", () => {
  expect(isReal, `${snapshotDir} has no real snapshot`).toBe(true);
});

describe.skipIf(!isReal)(`golden search set (${snapshotDir})`, () => {
  let runs: GoldenRun[];
  let queries: GoldenQuery[];

  beforeAll(() => {
    // An expected entity that has since left the list cannot be found; leave
    // it out rather than fail on a data change.
    queries = GOLDEN.map((q) => ({ ...q, expect: q.expect.filter((id) => listed.has(id)) })).filter(
      (q, i) => q.expect.length > 0 || (GOLDEN[i]?.expect.length ?? 0) === 0,
    );
    const gone = expected.filter((id) => !listed.has(id));
    if (gone.length) console.warn(`golden: no longer on the list, skipped: ${gone.join(", ")}`);
    const engine: SearchEngine = engineFromData(buildIndexData(datasets).data);
    runs = runGolden(engine, queries);
  }, 60_000);

  it(`recall at ${DEFAULT_MIN_SCORE} is at least ${MIN_RECALL * 100} %`, () => {
    const m = goldenMetrics(runs, DEFAULT_MIN_SCORE);
    expect(m.recall, JSON.stringify(m.misses, null, 1)).toBeGreaterThanOrEqual(MIN_RECALL);
  });

  it(`precision at ${DEFAULT_MIN_SCORE} is at least ${MIN_PRECISION * 100} %`, () => {
    const m = goldenMetrics(runs, DEFAULT_MIN_SCORE);
    const fps = m.falsePositiveList.map(
      (f) => `${f.q} → ${f.hit.id} ${f.hit.name} (${f.hit.score})`,
    );
    expect(m.precision, fps.join("\n")).toBeGreaterThanOrEqual(MIN_PRECISION);
  });

  it("finds nothing for the negative queries", () => {
    const m = goldenMetrics(runs, DEFAULT_MIN_SCORE);
    expect(m.negativesHit).toBe(0);
  });

  it("covers every category", () => {
    const categories = new Set(queries.map((q) => q.category));
    expect(categories.size).toBe(12);
    expect(queries.filter((q) => q.expect.length).length).toBeGreaterThanOrEqual(100);
  });
});
