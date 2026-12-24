// Refresh one dataset's snapshot (PLAN.md §5.4 steps 1–6):
// check → fetch → parse → validate → sanity checks → diff → write.
//
// Committing to the `data` branch, deploying and failure issues
// are .github/workflows/refresh.yml with pipeline/ci/ (PLAN.md §5.4, §9).
//
// CLI: node pipeline/refresh.ts [--dataset ofac-sdn] [--out data/live]
//        [--source file.xml] [--force]
// Prints a human-readable report to stderr and a JSON summary to stdout.

import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ENTITY_KINDS, Entity, type EntityKind, type SourceMeta } from "../src/lib/schema.ts";
import { adapters, getAdapter } from "./datasets/registry.ts";
import type { DatasetAdapter, RawSource } from "./datasets/types.ts";
import {
  baselineCommitMessage,
  byEntityId,
  checkedCommitMessage,
  commitMessage,
  diffCounts,
  diffEntities,
  isEmptyDiff,
  mergeChangeSets,
  republishedCommitMessage,
  toChangeSet,
  updateTombstones,
} from "./diff.ts";
import { hashFile } from "./lib/files.ts";
import { LIVE_DIR, RAW_DIR } from "./paths.ts";
import { DEFAULT_SANITY, runSanityChecks, type SanityConfig, type SanityResult } from "./sanity.ts";
import {
  changeLogPath,
  entitiesPath,
  readChangeLog,
  readEntities,
  readMeta,
  readTombstones,
  writeChangeLog,
  writeEntities,
  writeMeta,
  writeTombstones,
} from "./snapshot.ts";

export interface RefreshOptions {
  adapter: DatasetAdapter;
  /** Snapshot root (the `data` branch layout). */
  outDir: string;
  /** Downloads go to <rawDir>/<dataset>/. */
  rawDir?: string;
  /** Use this local source file: skips the update check and the download. */
  source?: string;
  /** Re-process unchanged sources and write despite failed sanity checks. */
  force?: boolean;
  /** Overrides of the sanity thresholds (after the adapter's own). */
  sanity?: Partial<SanityConfig>;
  now?: () => Date;
  log?: (message: string) => void;
}

export type RefreshStatus =
  /** The update check says nothing changed; only `lastChecked` is written. */
  | "unchanged"
  /** Downloaded, but the bytes match the snapshot; only meta.json changes. */
  | "same-content"
  /** First snapshot of this dataset: no diff, no change log. */
  | "baseline"
  /** New snapshot written, with a diff against the previous one. */
  | "updated"
  /** The refresh failed and wrote nothing; `error` says why (CLI only). */
  | "failed";

export interface ValidationFailure {
  id: string;
  issues: string[];
}

export interface RefreshSummary {
  dataset: string;
  status: RefreshStatus;
  reason: string;
  /** Why the refresh failed, when `status` is "failed" (also in `reason`). */
  error?: string;
  forced: boolean;
  dataAsOf?: string;
  previousDataAsOf?: string;
  entityCount?: number;
  kinds?: Record<EntityKind, number>;
  diff?: { added: number; removed: number; modified: number };
  changeLog?: string;
  /**
   * For the `data` branch commit (PLAN.md §5.4 step 7). Every successful
   * refresh writes at least `lastChecked`; absent only when it failed.
   */
  commitMessage?: string;
  sanity?: SanityResult;
  parseStats?: Record<string, number>;
  warnings: string[];
  /** Relationships whose target is not an entity of this dataset. */
  danglingRelationships?: number;
  validationFailures?: ValidationFailure[];
  entitiesBytes?: number;
  timingsMs: Record<string, number>;
  peakRssMB: number;
}

export class RefreshError extends Error {
  readonly summary: RefreshSummary;
  constructor(message: string, summary: RefreshSummary) {
    super(message);
    this.summary = summary;
  }
}

const peakRssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);

function timer() {
  let last = performance.now();
  const laps: Record<string, number> = {};
  return {
    laps,
    lap(name: string) {
      const now = performance.now();
      laps[name] = Math.round(now - last);
      last = now;
    },
  };
}

export async function runRefresh(opts: RefreshOptions): Promise<RefreshSummary> {
  const { adapter, outDir } = opts;
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => {});
  const force = opts.force ?? false;
  const t = timer();
  const summary: RefreshSummary = {
    dataset: adapter.id,
    status: "unchanged",
    reason: "",
    forced: false,
    warnings: [],
    timingsMs: t.laps,
    peakRssMB: 0,
  };
  const done = (status: RefreshStatus, reason: string) => {
    summary.status = status;
    summary.reason = reason;
    summary.peakRssMB = peakRssMB();
    return summary;
  };
  const fail = (message: string): never => {
    summary.peakRssMB = peakRssMB();
    throw new RefreshError(message, summary);
  };

  const prevMeta = await readMeta(outDir, adapter.id);
  if (prevMeta) summary.previousDataAsOf = prevMeta.dataAsOf;

  // 1–2. Check and fetch, or take a local file.
  let raw: RawSource;
  let lastModified: string | undefined;
  if (opts.source) {
    const path = resolve(opts.source);
    raw = { path, fetchedAt: now().toISOString(), ...(await hashFile(path)) };
    log(`source: ${path} (${raw.bytes} bytes)`);
    t.lap("hash");
  } else {
    const check = await adapter.checkForUpdate(prevMeta);
    t.lap("check");
    log(`check: ${check.reason}`);
    if (prevMeta && !check.changed && !force) {
      // The site shows when each list was last checked, so record it.
      const lastChecked = now().toISOString();
      await writeMeta(outDir, { ...prevMeta, lastChecked });
      summary.dataAsOf = prevMeta.dataAsOf;
      summary.commitMessage = checkedCommitMessage(adapter.id, lastChecked);
      return done("unchanged", check.reason);
    }
    raw = await adapter.fetch(join(opts.rawDir ?? RAW_DIR, adapter.id));
    t.lap("fetch");
    log(`fetched ${raw.bytes} bytes → ${raw.path}`);
    lastModified = check.lastModified;
  }
  lastModified ??= raw.lastModified;

  if (prevMeta && raw.sha256 === prevMeta.sha256 && !force) {
    // Same bytes: record the check, and the source's timestamp if it is new so
    // the next check can stop at HEAD. Stop here.
    const lastChecked = now().toISOString();
    summary.dataAsOf = prevMeta.dataAsOf;
    await writeMeta(outDir, {
      ...prevMeta,
      ...(lastModified ? { lastModified } : {}),
      lastChecked,
    });
    summary.commitMessage =
      lastModified && lastModified !== prevMeta.lastModified
        ? republishedCommitMessage(adapter.id, prevMeta.dataAsOf, lastModified)
        : checkedCommitMessage(adapter.id, lastChecked);
    return done("same-content", "sha256 matches the previous snapshot");
  }

  // 3–4. Parse and validate every entity.
  const parsed = adapter.parse(raw);
  const entities: Entity[] = [];
  const failures: ValidationFailure[] = [];
  for await (const candidate of parsed.entities) {
    const result = Entity.safeParse(candidate);
    if (result.success) entities.push(result.data);
    else {
      failures.push({
        id: candidate.id,
        issues: result.error.issues.map((i) => `${i.path.join(".") || "(entity)"}: ${i.message}`),
      });
    }
  }
  const info = parsed.info();
  t.lap("parse");
  summary.dataAsOf = info.dataAsOf;
  summary.parseStats = info.stats;
  summary.warnings = info.warnings;

  const seen = new Set<string>();
  for (const e of entities) {
    if (seen.has(e.id)) failures.push({ id: e.id, issues: ["duplicate id"] });
    seen.add(e.id);
  }
  if (failures.length > 0) {
    summary.validationFailures = failures;
    fail(`${failures.length} entities failed validation`);
  }
  entities.sort(byEntityId);

  const kinds = Object.fromEntries(ENTITY_KINDS.map((k) => [k, 0])) as Record<EntityKind, number>;
  for (const e of entities) kinds[e.kind]++;
  summary.entityCount = entities.length;
  summary.kinds = kinds;
  summary.danglingRelationships = entities
    .flatMap((e) => e.relationships)
    .filter((r) => r.targetId.startsWith(`${adapter.id}:`) && !seen.has(r.targetId)).length;

  // 5–6. Diff and sanity checks.
  const prevEntities = prevMeta ? await readEntities(outDir, adapter.id) : null;
  const diff = prevEntities ? diffEntities(prevEntities, entities) : null;
  t.lap("diff");
  if (diff) summary.diff = diffCounts(diff);

  const sanity = runSanityChecks(
    {
      previous:
        prevMeta && prevEntities ? { meta: prevMeta, entityCount: prevEntities.length } : null,
      dataAsOf: info.dataAsOf,
      entities,
      diff,
    },
    { ...DEFAULT_SANITY, ...adapter.sanity, ...opts.sanity },
  );
  summary.sanity = sanity;
  if (!sanity.ok) {
    if (!force) fail("sanity checks failed (re-run with --force to override)");
    summary.forced = true;
    log("sanity checks failed, overridden by --force");
  }

  // Write the snapshot.
  await writeEntities(outDir, adapter.id, entities);
  const meta: SourceMeta = {
    dataset: adapter.id,
    dataAsOf: info.dataAsOf,
    sourceUrl: adapter.sourceUrl,
    ...(lastModified ? { lastModified } : {}),
    ...(raw.etag ? { etag: raw.etag } : {}),
    sha256: raw.sha256,
    bytes: raw.bytes,
    entityCount: entities.length,
    kinds,
    fetchedAt: raw.fetchedAt,
    lastChecked: now().toISOString(),
  };
  await writeMeta(outDir, meta);
  summary.entitiesBytes = (await stat(entitiesPath(outDir, adapter.id))).size;

  if (!diff || !prevMeta) {
    await writeTombstones(outDir, adapter.id, await readTombstones(outDir, adapter.id));
    summary.commitMessage = baselineCommitMessage(adapter.id, info.dataAsOf, entities.length);
    t.lap("write");
    return done("baseline", "no previous snapshot: wrote a baseline without a change log");
  }

  await writeTombstones(
    outDir,
    adapter.id,
    updateTombstones(await readTombstones(outDir, adapter.id), diff, info.dataAsOf),
  );
  if (!isEmptyDiff(diff)) {
    let changeSet = toChangeSet(diff, info.dataAsOf, prevMeta.dataAsOf);
    const existing = await readChangeLog(outDir, info.dataAsOf);
    const earlier = existing?.datasets[adapter.id];
    if (earlier) changeSet = mergeChangeSets(earlier, changeSet);
    await writeChangeLog(outDir, {
      date: info.dataAsOf,
      datasets: { ...existing?.datasets, [adapter.id]: changeSet },
    });
    summary.changeLog = changeLogPath(outDir, info.dataAsOf);
  }
  summary.commitMessage = commitMessage(adapter.id, info.dataAsOf, diff);
  t.lap("write");
  return done(
    "updated",
    isEmptyDiff(diff) ? "source changed, entities unchanged" : "entities changed",
  );
}

/** Human-readable report of a summary. */
export function formatSummary(s: RefreshSummary): string {
  const lines = [`${s.dataset}: ${s.status} (${s.reason})`];
  if (s.dataAsOf)
    lines.push(`  data as of ${s.dataAsOf} (previous: ${s.previousDataAsOf ?? "none"})`);
  if (s.entityCount !== undefined) {
    const kinds = Object.entries(s.kinds ?? {})
      .map(([k, n]) => `${k} ${n}`)
      .join(", ");
    lines.push(`  ${s.entityCount} entities: ${kinds}`);
  }
  if (s.diff) lines.push(`  diff: +${s.diff.added} −${s.diff.removed} ~${s.diff.modified}`);
  for (const c of s.sanity?.checks ?? []) {
    lines.push(`  ${c.ok ? "ok  " : "FAIL"} ${c.name}: ${c.detail}`);
  }
  if (s.danglingRelationships) {
    lines.push(`  note: ${s.danglingRelationships} relationships point outside the dataset`);
  }
  for (const w of s.warnings) lines.push(`  warning: ${w}`);
  for (const f of (s.validationFailures ?? []).slice(0, 50)) {
    lines.push(`  invalid ${f.id}: ${f.issues.join("; ")}`);
  }
  if ((s.validationFailures?.length ?? 0) > 50) {
    lines.push(`  … and ${(s.validationFailures?.length ?? 0) - 50} more`);
  }
  const timings = Object.entries(s.timingsMs)
    .map(([k, ms]) => `${k} ${(ms / 1000).toFixed(2)} s`)
    .join(", ");
  lines.push(`  timings: ${timings}; peak RSS ${s.peakRssMB} MB`);
  if (s.entitiesBytes !== undefined) {
    lines.push(`  entities.ndjson: ${(s.entitiesBytes / 2 ** 20).toFixed(1)} MiB`);
  }
  return lines.join("\n");
}

async function main() {
  const { values } = parseArgs({
    options: {
      dataset: { type: "string", multiple: true },
      out: { type: "string" },
      "raw-dir": { type: "string" },
      source: { type: "string" },
      force: { type: "boolean", default: false },
    },
  });
  const selected = values.dataset?.map(getAdapter) ?? [...adapters];
  if (values.source && selected.length !== 1) {
    throw new Error("--source needs exactly one --dataset");
  }
  const outDir = resolve(values.out ?? LIVE_DIR);
  const summaries: RefreshSummary[] = [];
  let failed = false;
  for (const adapter of selected) {
    try {
      const summary = await runRefresh({
        adapter,
        outDir,
        rawDir: values["raw-dir"] ?? RAW_DIR,
        ...(values.source ? { source: values.source } : {}),
        force: values.force,
        log: (m) => console.error(`[${adapter.id}] ${m}`),
      });
      summaries.push(summary);
      console.error(formatSummary(summary));
    } catch (error) {
      failed = true;
      const message = (error as Error).message;
      // A RefreshError carries what was learnt before it (sanity checks,
      // validation failures); anything else (network, disk) only its message.
      const summary: RefreshSummary =
        error instanceof RefreshError
          ? error.summary
          : {
              dataset: adapter.id,
              status: "failed",
              reason: message,
              forced: false,
              warnings: [],
              timingsMs: {},
              peakRssMB: peakRssMB(),
            };
      summary.status = "failed";
      summary.reason = message;
      summary.error = message;
      summaries.push(summary);
      console.error(formatSummary(summary));
      console.error(`[${adapter.id}] FAILED: ${message}`);
    }
  }
  console.log(JSON.stringify({ outDir, datasets: summaries }, null, 2));
  if (failed) process.exitCode = 1;
}

if (import.meta.main) await main();
