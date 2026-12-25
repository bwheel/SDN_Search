// pnpm data:fixture: build data/fixture/ (a snapshot, laid out as in
// snapshot.ts) from each adapter's committed fixture, refreshing from every fixture version in turn
// so the snapshot also has a change log and tombstones. The output is
// deterministic: timestamps come from each version's dataAsOf.
//
// CLI: node pipeline/fixture.ts [--out data/fixture]

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { adapters } from "./datasets/registry.ts";
import type { DatasetAdapter } from "./datasets/types.ts";
import { FIXTURE_DIR } from "./paths.ts";
import { formatSummary, type RefreshSummary, runRefresh } from "./refresh.ts";

/** A tiny fixture changes by far more than the live thresholds allow. */
const FIXTURE_SANITY = { maxCountChangePct: 100, maxChangedPct: 100 };

export async function buildFixture(
  outDir: string,
  selected: readonly DatasetAdapter[] = adapters,
  log: (message: string) => void = () => {},
): Promise<RefreshSummary[]> {
  await rm(outDir, { recursive: true, force: true });
  const work = await mkdtemp(join(tmpdir(), "sss-fixture-"));
  const summaries: RefreshSummary[] = [];
  try {
    for (const adapter of selected) {
      if (!adapter.fixture) {
        log(`${adapter.id}: no fixture, skipped`);
        continue;
      }
      for (const version of await adapter.fixture()) {
        await mkdir(join(work, adapter.id), { recursive: true });
        const source = join(work, adapter.id, version.fileName);
        await writeFile(source, version.content);
        const at = new Date(`${version.dataAsOf}T23:00:00.000Z`);
        summaries.push(
          await runRefresh({
            adapter,
            outDir,
            source,
            sanity: FIXTURE_SANITY,
            now: () => at,
            log,
          }),
        );
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return summaries;
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  const outDir = resolve(values.out ?? FIXTURE_DIR);
  const summaries = await buildFixture(outDir, adapters, (m) => console.error(m));
  for (const s of summaries) console.error(formatSummary(s));
  console.error(`fixture snapshot written to ${outDir}`);
}

if (import.meta.main) await main();
