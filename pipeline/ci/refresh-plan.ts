// What the refresh job commits to the `data` branch, and whether it deploys
// (PLAN.md §4, §5.4 steps 7–8). Run by .github/workflows/refresh.yml after
// `node pipeline/refresh.ts`:
//
//   node pipeline/ci/refresh-plan.ts --report refresh.json --data-dir data/live
//     --message-file data-commit.txt [--now 2026-12-21T23:05:00Z]
//
// - The refresh wrote something (a new snapshot, a baseline, or a republished
//   source's Last-Modified): commit it with the refresh's commit message.
//   Deploy only if the data changed (status "updated" or "baseline").
// - Nothing written, but the data branch's last commit is more than 45 days
//   old: write a heartbeat (`lastChecked` in each meta.json) and commit that,
//   so GitHub keeps the scheduled workflow enabled. No deploy.
// - Otherwise: nothing.
//
// Writes the commit message to --message-file, and `action`, `deploy` and
// `age-days` to $GITHUB_OUTPUT and a table to $GITHUB_STEP_SUMMARY when set.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { RefreshStatus, RefreshSummary } from "../refresh.ts";
import { readMeta, writeMeta } from "../snapshot.ts";

/** GitHub disables scheduled workflows after 60 days without activity. */
export const HEARTBEAT_AFTER_DAYS = 45;
const DAY_MS = 86_400_000;

/** The JSON `pipeline/refresh.ts` prints on stdout. */
export interface RefreshReport {
  outDir: string;
  datasets: RefreshSummary[];
}

export function parseRefreshReport(text: string): RefreshReport {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`refresh report is not JSON: ${(error as Error).message}`);
  }
  const datasets = (value as RefreshReport | null)?.datasets;
  if (!Array.isArray(datasets) || datasets.some((d) => typeof d?.status !== "string")) {
    throw new Error("refresh report has no datasets[] with a status");
  }
  return value as RefreshReport;
}

/** Whole days from `then` to `now`, rounded down. */
export const ageInDays = (then: Date, now: Date): number =>
  Math.floor((now.getTime() - then.getTime()) / DAY_MS);

/** True when the last commit is more than `afterDays` days old. */
export function needsHeartbeat(
  lastCommitAt: Date | null,
  now: Date,
  afterDays: number = HEARTBEAT_AFTER_DAYS,
): boolean {
  if (!lastCommitAt) return false;
  return now.getTime() - lastCommitAt.getTime() > afterDays * DAY_MS;
}

/** Statuses after which the site must be rebuilt. */
const DEPLOY_STATUSES: ReadonlySet<RefreshStatus> = new Set(["baseline", "updated"]);

/**
 * One dataset: its own message (`ofac-sdn: data as of … (+N −N ~N)`).
 * Several: a subject line, then one line per dataset.
 */
export function dataCommitMessage(datasets: readonly RefreshSummary[]): string | null {
  const lines = datasets.flatMap((d) => (d.commitMessage ? [d.commitMessage] : []));
  if (lines.length === 0) return null;
  if (lines.length === 1) return lines[0] ?? null;
  return `data: ${lines.length} datasets refreshed\n\n${lines.join("\n")}`;
}

export const heartbeatCommitMessage = (lastCommitAt: Date, now: Date): string =>
  `heartbeat: no data change in ${ageInDays(lastCommitAt, now)} days (checked ${now
    .toISOString()
    .slice(0, 10)})`;

export type PlanAction = "commit" | "heartbeat" | "none";

export interface RefreshPlan {
  action: PlanAction;
  deploy: boolean;
  /** The commit message, unless the action is "none". */
  message: string | null;
  /** Days since the data branch's last commit, before this run. */
  ageDays: number | null;
  reason: string;
}

export function planRefresh(input: {
  report: RefreshReport;
  /** The data checkout has uncommitted changes (the refresh wrote files). */
  dirty: boolean;
  lastCommitAt: Date | null;
  now: Date;
  heartbeatAfterDays?: number;
}): RefreshPlan {
  const { report, dirty, lastCommitAt, now } = input;
  const ageDays = lastCommitAt ? ageInDays(lastCommitAt, now) : null;
  const failed = report.datasets.filter((d) => d.status === "failed");
  if (failed.length > 0) {
    // refresh.ts exits non-zero first, so the workflow never gets here; but
    // never commit half a refresh.
    throw new Error(`refresh failed for ${failed.map((d) => d.dataset).join(", ")}`);
  }
  if (dirty) {
    const statuses = report.datasets.map((d) => `${d.dataset} ${d.status}`).join(", ");
    return {
      action: "commit",
      deploy: report.datasets.some((d) => DEPLOY_STATUSES.has(d.status)),
      message: dataCommitMessage(report.datasets) ?? `data: refresh (${statuses})`,
      ageDays,
      reason: statuses,
    };
  }
  if (lastCommitAt && needsHeartbeat(lastCommitAt, now, input.heartbeatAfterDays)) {
    return {
      action: "heartbeat",
      deploy: false,
      message: heartbeatCommitMessage(lastCommitAt, now),
      ageDays,
      reason: `no change, and the data branch is ${ageDays} days old`,
    };
  }
  return {
    action: "none",
    deploy: false,
    message: null,
    ageDays,
    reason:
      ageDays === null
        ? "no change"
        : `no change; the data branch was last committed ${ageDays} days ago`,
  };
}

/** Set `lastChecked` in every dataset's meta.json (the heartbeat). */
export async function touchLastChecked(snapshotDir: string, now: Date): Promise<string[]> {
  let ids: string[];
  try {
    ids = (await readdir(join(snapshotDir, "datasets"), { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const touched: string[] = [];
  for (const id of ids) {
    const meta = await readMeta(snapshotDir, id);
    if (!meta) continue;
    await writeMeta(snapshotDir, { ...meta, lastChecked: now.toISOString() });
    touched.push(id);
  }
  return touched;
}

/** Markdown for the job summary: one row per dataset, then the plan. */
export function planSummary(report: RefreshReport, plan: RefreshPlan): string {
  const rows = report.datasets.map((d) => {
    const diff = d.diff ? `+${d.diff.added} −${d.diff.removed} ~${d.diff.modified}` : "";
    const cells = [d.dataset, d.status, d.dataAsOf ?? "", diff, d.reason];
    return `| ${cells.map((c) => c.replaceAll("|", "\\|")).join(" | ")} |`;
  });
  return [
    "### Data refresh",
    "",
    "| Dataset | Status | Data as of | Diff | Reason |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    `**Plan:** ${plan.action}${plan.deploy ? ", then deploy" : ""} (${plan.reason}).`,
    ...(plan.message ? ["", "```", plan.message, "```"] : []),
    "",
  ].join("\n");
}

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

async function main() {
  const { values } = parseArgs({
    options: {
      report: { type: "string" },
      "data-dir": { type: "string" },
      "message-file": { type: "string" },
      now: { type: "string" },
    },
  });
  if (!values.report || !values["data-dir"] || !values["message-file"]) {
    throw new Error(
      "usage: refresh-plan.ts --report <json> --data-dir <dir> --message-file <file>",
    );
  }
  const dataDir = resolve(values["data-dir"]);
  const now = values.now ? new Date(values.now) : new Date();
  const report = parseRefreshReport(readFileSync(values.report, "utf8"));
  const lastCommit = git(dataDir, "log", "-1", "--format=%cI");
  const plan = planRefresh({
    report,
    dirty: git(dataDir, "status", "--porcelain") !== "",
    lastCommitAt: lastCommit ? new Date(lastCommit) : null,
    now,
  });
  if (plan.action === "heartbeat") {
    const touched = await touchLastChecked(dataDir, now);
    console.error(`heartbeat: lastChecked updated for ${touched.join(", ")}`);
  }
  if (plan.message) writeFileSync(values["message-file"], `${plan.message}\n`);
  console.error(`plan: ${plan.action}${plan.deploy ? " + deploy" : ""} (${plan.reason})`);

  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(
      output,
      `action=${plan.action}\ndeploy=${plan.deploy}\nage-days=${plan.ageDays ?? ""}\n`,
    );
  }
  const stepSummary = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummary) appendFileSync(stepSummary, planSummary(report, plan));
}

if (import.meta.main) await main();
