// Golden-set report for tuning: recall and precision across thresholds, then
// the misses and false positives at the chosen one.
//
// Usage: node tests/golden/report.ts [--data-dir <snapshot>] [--threshold 80]
//          [--index <dir>]   (load a built index instead of building one)
//          [--verbose]       (list every false positive)

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { resolveSnapshotDir } from "../../pipeline/paths.ts";
import { DEFAULT_MIN_SCORE } from "../../src/lib/score.ts";
import { engineFromIndexDir, engineFromSnapshot } from "./engine.ts";
import { goldenMetrics, runGolden } from "./evaluate.ts";
import { GOLDEN } from "./queries.ts";

const { values } = parseArgs({
  options: {
    "data-dir": { type: "string" },
    index: { type: "string" },
    threshold: { type: "string" },
    verbose: { type: "boolean" },
  },
});
const threshold = Number(values.threshold ?? DEFAULT_MIN_SCORE);
const t0 = performance.now();
const engine = values.index
  ? engineFromIndexDir(resolve(values.index))
  : await engineFromSnapshot(resolve(values["data-dir"] ?? resolveSnapshotDir()));
const t1 = performance.now();
const runs = runGolden(engine, GOLDEN);
const times = runs.map((r) => r.ms).sort((a, b) => a - b);
console.log(
  `${GOLDEN.length} queries; engine ready in ${((t1 - t0) / 1000).toFixed(1)} s; ` +
    `query median ${times[Math.floor(times.length / 2)]?.toFixed(1)} ms, ` +
    `p95 ${times[Math.floor(times.length * 0.95)]?.toFixed(1)} ms, max ${times.at(-1)?.toFixed(1)} ms (Node)`,
);

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
console.log("\nthreshold  recall   precision  top-1   FP  negatives hit");
for (let t = 50; t <= 95; t += 5) {
  const m = goldenMetrics(runs, t);
  console.log(
    `${String(t).padStart(9)}  ${pct(m.recall).padStart(6)}  ${pct(m.precision).padStart(9)}  ` +
      `${pct(m.top1).padStart(6)}  ${String(m.falsePositives).padStart(3)}  ${m.negativesHit}/${m.negatives}`,
  );
}

const m = goldenMetrics(runs, threshold);
console.log(
  `\nAt ${threshold}: recall ${m.found}/${m.expected}, precision ${m.truePositives}/${m.truePositives + m.falsePositives}`,
);
for (const [cat, c] of Object.entries(m.byCategory)) {
  console.log(`  ${cat.padEnd(16)} ${c.found}/${c.expected}`);
}
console.log("\nMisses:");
for (const x of m.misses) {
  console.log(
    `  [${x.category}] ${JSON.stringify(x.q)} → ${x.id}: score ${x.score}, rank ${x.rank ?? "-"}`,
  );
}
const fpByQuery = new Map<string, typeof m.falsePositiveList>();
for (const fp of m.falsePositiveList) fpByQuery.set(fp.q, [...(fpByQuery.get(fp.q) ?? []), fp]);
console.log("\nFalse positives:");
for (const [q, fps] of fpByQuery) {
  const shown = values.verbose ? fps : fps.slice(0, 4);
  console.log(
    `  ${JSON.stringify(q)} (${fps.length}): ${shown.map((f) => `${f.hit.score} ${f.hit.id} ${f.hit.name} [${f.hit.field}: ${f.hit.text.slice(0, 40)}]`).join(" | ")}`,
  );
}
