// What the refresh job commits to the `data` branch, and whether it deploys
// (PLAN.md §4, §5.4 steps 7–8). Run by .github/workflows/refresh.yml after
// `node pipeline/refresh.ts`:
//
//   node pipeline/ci/refresh-plan.ts --report refresh.json --data-dir data/live
//     --message-file data-commit.txt
//
// - Every successful refresh writes at least `lastChecked` in meta.json: commit
//   it with the refresh's commit message, and deploy, because the site shows
//   the date of the last check. The daily commit also keeps GitHub from
//   disabling the scheduled workflow after 60 days without activity.
// - Nothing written: nothing to do.
//
// Writes the commit message to --message-file, and `action` and `deploy` to
// $GITHUB_OUTPUT and a table to $GITHUB_STEP_SUMMARY when set.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { RefreshSummary } from "../refresh.ts";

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

export type PlanAction = "commit" | "none";

export interface RefreshPlan {
  action: PlanAction;
  deploy: boolean;
  /** The commit message, unless the action is "none". */
  message: string | null;
  reason: string;
}

export function planRefresh(input: {
  report: RefreshReport;
  /** The data checkout has uncommitted changes (the refresh wrote files). */
  dirty: boolean;
}): RefreshPlan {
  const { report, dirty } = input;
  const failed = report.datasets.filter((d) => d.status === "failed");
  if (failed.length > 0) {
    // refresh.ts exits non-zero first, so the workflow never gets here; but
    // never commit half a refresh.
    throw new Error(`refresh failed for ${failed.map((d) => d.dataset).join(", ")}`);
  }
  if (!dirty) return { action: "none", deploy: false, message: null, reason: "nothing written" };
  const statuses = report.datasets.map((d) => `${d.dataset} ${d.status}`).join(", ");
  return {
    action: "commit",
    deploy: true,
    message: dataCommitMessage(report.datasets) ?? `data: refresh (${statuses})`,
    reason: statuses,
  };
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
    },
  });
  if (!values.report || !values["data-dir"] || !values["message-file"]) {
    throw new Error(
      "usage: refresh-plan.ts --report <json> --data-dir <dir> --message-file <file>",
    );
  }
  const dataDir = resolve(values["data-dir"]);
  const report = parseRefreshReport(readFileSync(values.report, "utf8"));
  const plan = planRefresh({
    report,
    dirty: git(dataDir, "status", "--porcelain") !== "",
  });
  if (plan.message) writeFileSync(values["message-file"], `${plan.message}\n`);
  console.error(`plan: ${plan.action}${plan.deploy ? " + deploy" : ""} (${plan.reason})`);

  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(output, `action=${plan.action}\ndeploy=${plan.deploy}\n`);
  }
  const stepSummary = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummary) appendFileSync(stepSummary, planSummary(report, plan));
}

if (import.meta.main) await main();
