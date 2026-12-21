// The body of the `refresh-failure` issue that .github/workflows/refresh.yml
// opens, or comments on, when a refresh or its deploy fails (PLAN.md §5.4
// step 9). Prints Markdown on stdout:
//
//   node pipeline/ci/failure-issue.ts --run-url <url> --refresh <result>
//     --deploy <result> [--report refresh.json] [--log refresh.log]
//
// The report and log are optional: a job can fail before the refresh runs.

import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseRefreshReport, type RefreshReport } from "./refresh-plan.ts";

export const FAILURE_LABEL = "refresh-failure";
export const FAILURE_TITLE = "Data refresh failed";

/** Lines of the refresh log quoted in the issue, counted from the end. */
const LOG_LINES = 80;
/** Invalid entities listed by id before "and N more". */
const MAX_INVALID = 20;

export interface FailureContext {
  runUrl: string;
  /** `needs.<job>.result`: success, failure, cancelled or skipped. */
  refreshResult: string;
  deployResult: string;
  report: RefreshReport | null;
  log: string | null;
  /** When the run happened, for the heading. */
  now: Date;
}

/** The last `n` lines, in a code fence that the text cannot close. */
export function logExcerpt(log: string, n: number = LOG_LINES): string {
  const lines = log.trimEnd().split("\n");
  const tail = lines.slice(-n).join("\n");
  let fence = "```";
  while (tail.includes(fence)) fence += "`";
  const cut = lines.length > n ? `(last ${n} of ${lines.length} lines)\n\n` : "";
  return `${cut}${fence}text\n${tail}\n${fence}`;
}

export function failureIssueBody(ctx: FailureContext): string {
  const when = ctx.now.toISOString().replace("T", " ").slice(0, 16);
  const failedJobs = [
    ctx.refreshResult === "failure" ? "the refresh" : null,
    ctx.deployResult === "failure" ? "the deploy" : null,
  ].filter(Boolean);
  const out: string[] = [
    `### ${when} UTC: ${failedJobs.join(" and ") || "the run"} failed`,
    "",
    `Run: ${ctx.runUrl}`,
    "",
  ];

  if (ctx.deployResult === "failure") {
    out.push(
      "The new data was committed to the `data` branch, but the site was not deployed. " +
        "The live site still shows the previous data. Re-run the failed jobs, or run the " +
        "Deploy workflow on `master` once the cause is fixed.",
      "",
    );
  }

  for (const d of ctx.report?.datasets ?? []) {
    out.push(`#### ${d.dataset}: ${d.status}`, "", d.reason ? `${d.reason}.` : "", "");
    if (d.dataAsOf) {
      out.push(`- Data as of ${d.dataAsOf} (previous: ${d.previousDataAsOf ?? "none"})`);
    }
    if (d.diff) out.push(`- Diff: +${d.diff.added} −${d.diff.removed} ~${d.diff.modified}`);
    for (const c of d.sanity?.checks ?? []) {
      if (!c.ok) out.push(`- Sanity check failed: **${c.name}**: ${c.detail}`);
    }
    const invalid = d.validationFailures ?? [];
    for (const f of invalid.slice(0, MAX_INVALID)) {
      out.push(`- Invalid \`${f.id}\`: ${f.issues.join("; ")}`);
    }
    if (invalid.length > MAX_INVALID) out.push(`- … and ${invalid.length - MAX_INVALID} more`);
    out.push("");
  }
  if (ctx.refreshResult === "failure" && !ctx.report) {
    out.push("The refresh stopped before it wrote a report (see the run log).", "");
  }

  const sanityFailed = ctx.report?.datasets.some((d) => d.sanity && !d.sanity.ok);
  if (sanityFailed) {
    out.push(
      "Sanity checks guard against a broken or truncated source. If the change is genuine " +
        "(check the publisher's announcements), run the **Refresh data** workflow manually " +
        "with **force** to accept it.",
      "",
    );
  }

  if (ctx.log?.trim())
    out.push(
      "<details><summary>Refresh log</summary>",
      "",
      logExcerpt(ctx.log),
      "",
      "</details>",
      "",
    );
  out.push(
    `This issue closes automatically after the next successful refresh. Label: \`${FAILURE_LABEL}\`.`,
  );
  return `${out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

const readIfExists = (path: string | undefined) =>
  path && existsSync(path) ? readFileSync(path, "utf8") : null;

function main() {
  const { values } = parseArgs({
    options: {
      "run-url": { type: "string", default: "" },
      refresh: { type: "string", default: "" },
      deploy: { type: "string", default: "" },
      report: { type: "string" },
      log: { type: "string" },
    },
  });
  const reportText = readIfExists(values.report);
  let report: RefreshReport | null = null;
  try {
    report = reportText ? parseRefreshReport(reportText) : null;
  } catch (error) {
    console.error(`ignoring the refresh report: ${(error as Error).message}`);
  }
  process.stdout.write(
    failureIssueBody({
      runUrl: values["run-url"],
      refreshResult: values.refresh,
      deployResult: values.deploy,
      report,
      log: readIfExists(values.log),
      now: new Date(),
    }),
  );
}

if (import.meta.main) main();
