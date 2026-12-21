// The workflow helpers in pipeline/ci/ (PLAN.md §4, §5.4, §9): the refresh
// plan and heartbeat, the failure issue, and the site size report.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FAILURE_LABEL, failureIssueBody, logExcerpt } from "../../../pipeline/ci/failure-issue.ts";
import {
  ageInDays,
  dataCommitMessage,
  HEARTBEAT_AFTER_DAYS,
  needsHeartbeat,
  parseRefreshReport,
  planRefresh,
  planSummary,
  type RefreshReport,
  touchLastChecked,
} from "../../../pipeline/ci/refresh-plan.ts";
import {
  classify,
  measureSite,
  PAGES_LIMIT_BYTES,
  parseGnuTime,
  type SiteSize,
  siteReport,
} from "../../../pipeline/ci/site-report.ts";
import { ofacSdn } from "../../../pipeline/datasets/ofac-sdn/adapter.ts";
import { assembleFixture } from "../../../pipeline/datasets/ofac-sdn/fixture.ts";
import { type RefreshSummary, runRefresh } from "../../../pipeline/refresh.ts";
import { readMeta } from "../../../pipeline/snapshot.ts";
import { tempDir } from "../helpers.ts";

const DAY = 86_400_000;
const NOW = new Date("2026-12-21T23:05:00Z");
const daysAgo = (d: number, extraMs = 0) => new Date(NOW.getTime() - d * DAY - extraMs);

function summary(over: Partial<RefreshSummary> = {}): RefreshSummary {
  return {
    dataset: "ofac-sdn",
    status: "unchanged",
    reason: "Last-Modified unchanged",
    forced: false,
    warnings: [],
    timingsMs: {},
    peakRssMB: 100,
    ...over,
  };
}
const report = (...datasets: RefreshSummary[]): RefreshReport => ({ outDir: "/x", datasets });

describe("heartbeat age", () => {
  it("counts whole days", () => {
    expect(ageInDays(daysAgo(0), NOW)).toBe(0);
    expect(ageInDays(daysAgo(45, -1), NOW)).toBe(44);
    expect(ageInDays(daysAgo(45), NOW)).toBe(45);
    expect(ageInDays(daysAgo(46, 1), NOW)).toBe(46);
  });

  it("is due only when the last commit is more than 45 days old", () => {
    expect(HEARTBEAT_AFTER_DAYS).toBe(45);
    expect(needsHeartbeat(daysAgo(10), NOW)).toBe(false);
    expect(needsHeartbeat(daysAgo(45), NOW)).toBe(false);
    expect(needsHeartbeat(daysAgo(45, 1), NOW)).toBe(true);
    expect(needsHeartbeat(daysAgo(59), NOW)).toBe(true);
    expect(needsHeartbeat(null, NOW)).toBe(false);
    expect(needsHeartbeat(daysAgo(8), NOW, 7)).toBe(true);
  });
});

describe("refresh summary handling", () => {
  it("parses the refresh CLI's JSON and rejects anything else", () => {
    const text = JSON.stringify(report(summary()));
    expect(parseRefreshReport(text).datasets[0]?.status).toBe("unchanged");
    expect(() => parseRefreshReport("> pnpm data:refresh\n{}")).toThrow(/not JSON/);
    expect(() => parseRefreshReport("{}")).toThrow(/datasets/);
    expect(() => parseRefreshReport('{"datasets":[{}]}')).toThrow(/status/);
  });

  it("uses the refresh's commit message, joining several datasets", () => {
    const a = summary({
      status: "updated",
      commitMessage: "ofac-sdn: data as of 2026-12-19 (+1 −0 ~2)",
    });
    const b = summary({
      dataset: "un",
      status: "baseline",
      commitMessage: "un: baseline, data as of 2026-12-20 (900 entities)",
    });
    expect(dataCommitMessage([a])).toBe("ofac-sdn: data as of 2026-12-19 (+1 −0 ~2)");
    expect(dataCommitMessage([a, summary({ dataset: "x" }), b])).toBe(
      "data: 2 datasets refreshed\n\nofac-sdn: data as of 2026-12-19 (+1 −0 ~2)\nun: baseline, data as of 2026-12-20 (900 entities)",
    );
    expect(dataCommitMessage([summary()])).toBeNull();
  });

  it("commits and deploys when the data changed", () => {
    const updated = summary({
      status: "updated",
      dataAsOf: "2026-12-19",
      diff: { added: 12, removed: 3, modified: 41 },
      commitMessage: "ofac-sdn: data as of 2026-12-19 (+12 −3 ~41)",
    });
    const plan = planRefresh({
      report: report(updated),
      dirty: true,
      lastCommitAt: daysAgo(1),
      now: NOW,
    });
    expect(plan).toMatchObject({
      action: "commit",
      deploy: true,
      message: "ofac-sdn: data as of 2026-12-19 (+12 −3 ~41)",
      ageDays: 1,
    });
    const baseline = summary({ status: "baseline", commitMessage: "ofac-sdn: baseline, …" });
    expect(
      planRefresh({ report: report(baseline), dirty: true, lastCommitAt: null, now: NOW }),
    ).toMatchObject({ action: "commit", deploy: true, ageDays: null });
  });

  it("commits a republished source's Last-Modified without deploying", () => {
    const same = summary({
      status: "same-content",
      commitMessage: "ofac-sdn: data as of 2026-12-18 republished unchanged (Last-Modified …)",
    });
    expect(
      planRefresh({ report: report(same), dirty: true, lastCommitAt: daysAgo(2), now: NOW }),
    ).toMatchObject({
      action: "commit",
      deploy: false,
      message: same.commitMessage,
    });
  });

  it("falls back to a generic message for changes without one", () => {
    const plan = planRefresh({
      report: report(summary()),
      dirty: true,
      lastCommitAt: daysAgo(2),
      now: NOW,
    });
    expect(plan.message).toBe("data: refresh (ofac-sdn unchanged)");
    expect(plan.deploy).toBe(false);
  });

  it("writes a heartbeat after 45 days without a commit, and nothing before", () => {
    const quiet = report(summary());
    expect(
      planRefresh({ report: quiet, dirty: false, lastCommitAt: daysAgo(45), now: NOW }),
    ).toMatchObject({
      action: "none",
      deploy: false,
      message: null,
      reason: "no change; the data branch was last committed 45 days ago",
    });
    expect(
      planRefresh({ report: quiet, dirty: false, lastCommitAt: daysAgo(46), now: NOW }),
    ).toMatchObject({
      action: "heartbeat",
      deploy: false,
      message: "heartbeat: no data change in 46 days (checked 2026-12-21)",
      ageDays: 46,
    });
  });

  it("never plans a commit for a failed refresh", () => {
    const failed = summary({
      status: "failed",
      reason: "sanity checks failed",
      error: "sanity checks failed",
    });
    expect(() =>
      planRefresh({ report: report(failed), dirty: true, lastCommitAt: daysAgo(1), now: NOW }),
    ).toThrow(/refresh failed for ofac-sdn/);
  });

  it("summarizes the run for the job page", () => {
    const updated = summary({
      status: "updated",
      dataAsOf: "2026-12-19",
      reason: "entities changed | really",
      diff: { added: 1, removed: 2, modified: 3 },
      commitMessage: "ofac-sdn: data as of 2026-12-19 (+1 −2 ~3)",
    });
    const plan = planRefresh({
      report: report(updated),
      dirty: true,
      lastCommitAt: daysAgo(1),
      now: NOW,
    });
    const md = planSummary(report(updated), plan);
    expect(md).toContain(
      "| ofac-sdn | updated | 2026-12-19 | +1 −2 ~3 | entities changed \\| really |",
    );
    expect(md).toContain("**Plan:** commit, then deploy");
    expect(md).toContain("ofac-sdn: data as of 2026-12-19 (+1 −2 ~3)");
  });
});

/** A snapshot from the fixture in a fresh git repository, last committed `age` days before NOW. */
async function snapshotRepo(ageDays: number) {
  const dir = await tempDir();
  const source = join(dir, "v1.xml");
  await writeFile(source, await assembleFixture(["person", "vessel"], "2026-11-27"));
  const repo = join(dir, "data");
  await runRefresh({
    adapter: ofacSdn,
    outDir: repo,
    source,
    sanity: { maxCountChangePct: 100, maxChangedPct: 100 },
    now: () => new Date("2026-11-27T23:00:00Z"),
  });
  const date = daysAgo(ageDays).toISOString();
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" });
  git("init", "-q", "-b", "data");
  git("add", "-A");
  git("commit", "-q", "--no-gpg-sign", "-m", "baseline");
  return { dir, repo, git };
}

function runPlanCli(dir: string, repo: string, reportJson: RefreshReport) {
  const reportPath = join(dir, "refresh.json");
  const output = join(dir, "github-output");
  const stepSummary = join(dir, "step-summary");
  const messageFile = join(dir, "msg.txt");
  return writeFile(reportPath, JSON.stringify(reportJson)).then(() => {
    const result = spawnSync(
      process.execPath,
      [
        "pipeline/ci/refresh-plan.ts",
        "--report",
        reportPath,
        "--data-dir",
        repo,
        "--message-file",
        messageFile,
        "--now",
        NOW.toISOString(),
      ],
      {
        encoding: "utf8",
        env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: stepSummary },
      },
    );
    return { result, output, stepSummary, messageFile };
  });
}

describe("refresh-plan CLI on a data checkout", () => {
  it("writes the heartbeat into meta.json when the branch is too old", async () => {
    const { dir, repo, git } = await snapshotRepo(50);
    const before = await readMeta(repo, "ofac-sdn");
    const { result, output, messageFile } = await runPlanCli(dir, repo, report(summary()));
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(output, "utf8")).toBe("action=heartbeat\ndeploy=false\nage-days=50\n");
    expect(await readFile(messageFile, "utf8")).toBe(
      "heartbeat: no data change in 50 days (checked 2026-12-21)\n",
    );
    const after = await readMeta(repo, "ofac-sdn");
    expect(after).toEqual({ ...before, lastChecked: NOW.toISOString() });
    expect(git("status", "--porcelain").trim()).toBe("M datasets/ofac-sdn/meta.json");
  });

  it("does nothing when the branch is recent and nothing changed", async () => {
    const { dir, repo, git } = await snapshotRepo(3);
    const { result, output, stepSummary } = await runPlanCli(dir, repo, report(summary()));
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(output, "utf8")).toBe("action=none\ndeploy=false\nage-days=3\n");
    expect(await readFile(stepSummary, "utf8")).toContain("**Plan:** none");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("commits what the refresh wrote, with its message", async () => {
    const { dir, repo } = await snapshotRepo(1);
    await mkdir(join(repo, "changes"), { recursive: true });
    await writeFile(join(repo, "changes", "2026-12-19.json"), "{}\n");
    const updated = summary({
      status: "updated",
      commitMessage: "ofac-sdn: data as of 2026-12-19 (+1 −0 ~0)",
    });
    const { result, output, messageFile } = await runPlanCli(dir, repo, report(updated));
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(output, "utf8")).toBe("action=commit\ndeploy=true\nage-days=1\n");
    expect(await readFile(messageFile, "utf8")).toBe(
      "ofac-sdn: data as of 2026-12-19 (+1 −0 ~0)\n",
    );
  });

  it("updates lastChecked only where a meta.json exists", async () => {
    const dir = await tempDir();
    expect(await touchLastChecked(dir, NOW)).toEqual([]);
    await mkdir(join(dir, "datasets", "empty"), { recursive: true });
    expect(await touchLastChecked(dir, NOW)).toEqual([]);
  });
});

describe("refresh CLI failures", () => {
  it("reports a failed dataset with status failed and exits non-zero", async () => {
    const dir = await tempDir();
    const result = spawnSync(
      process.execPath,
      [
        "pipeline/refresh.ts",
        "--dataset",
        "ofac-sdn",
        "--source",
        join(dir, "missing.xml"),
        "--out",
        join(dir, "out"),
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    const parsed = parseRefreshReport(result.stdout);
    expect(parsed.datasets[0]).toMatchObject({ dataset: "ofac-sdn", status: "failed" });
    expect(parsed.datasets[0]?.error).toMatch(/ENOENT/);
    expect(result.stderr).toContain("FAILED");
  });
});

describe("failure issue", () => {
  const base = {
    runUrl: "https://github.com/o/r/actions/runs/1",
    refreshResult: "failure",
    deployResult: "skipped",
    now: NOW,
  };

  it("explains failed sanity checks and how to override them", () => {
    const failed = summary({
      status: "failed",
      reason: "sanity checks failed (re-run with --force to override)",
      dataAsOf: "2026-12-19",
      previousDataAsOf: "2026-12-18",
      diff: { added: 900, removed: 4, modified: 10 },
      sanity: {
        ok: false,
        checks: [
          { name: "entity count change", ok: false, detail: "+4.56 % (limit 3 %)" },
          { name: "not empty", ok: true, detail: "20531 entities" },
        ],
      },
    });
    const body = failureIssueBody({ ...base, report: report(failed), log: "line 1\nline 2\n" });
    expect(body).toContain("### 2026-12-21 23:05 UTC: the refresh failed");
    expect(body).toContain("Run: https://github.com/o/r/actions/runs/1");
    expect(body).toContain("#### ofac-sdn: failed");
    expect(body).toContain("- Data as of 2026-12-19 (previous: 2026-12-18)");
    expect(body).toContain("- Diff: +900 −4 ~10");
    expect(body).toContain("- Sanity check failed: **entity count change**: +4.56 % (limit 3 %)");
    expect(body).not.toContain("not empty");
    expect(body).toContain("with **force**");
    expect(body).toContain("```text\nline 1\nline 2\n```");
    expect(body).toContain(`Label: \`${FAILURE_LABEL}\``);
    expect(body).not.toMatch(/\n{3}/);
  });

  it("lists at most 20 invalid entities", () => {
    const failures = Array.from({ length: 25 }, (_, i) => ({
      id: `ofac-sdn:${i}`,
      issues: ["name: required"],
    }));
    const failed = summary({
      status: "failed",
      reason: "25 entities failed validation",
      validationFailures: failures,
    });
    const body = failureIssueBody({ ...base, report: report(failed), log: null });
    expect(body).toContain("- Invalid `ofac-sdn:19`: name: required");
    expect(body).not.toContain("ofac-sdn:20`");
    expect(body).toContain("- … and 5 more");
    expect(body).not.toContain("Refresh log");
  });

  it("says the data was committed when only the deploy failed", () => {
    const updated = summary({ status: "updated", reason: "entities changed" });
    const body = failureIssueBody({
      ...base,
      refreshResult: "success",
      deployResult: "failure",
      report: report(updated),
      log: "",
    });
    expect(body).toContain("the deploy failed");
    expect(body).toContain("committed to the `data` branch, but the site was not deployed");
  });

  it("copes with a run that failed before the refresh wrote a report", () => {
    const body = failureIssueBody({ ...base, report: null, log: null });
    expect(body).toContain("stopped before it wrote a report");
  });

  it("quotes the end of the log in a fence the log cannot close", () => {
    const log = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n");
    const excerpt = logExcerpt(`${log}\n`, 80);
    expect(excerpt.startsWith("(last 80 of 100 lines)\n\n```text\nline 21\n")).toBe(true);
    expect(excerpt.endsWith("line 100\n```")).toBe(true);
    expect(logExcerpt("a ``` b")).toBe("````text\na ``` b\n````");
  });
});

describe("site size report", () => {
  const empty = (): SiteSize => ({
    total: { files: 0, bytes: 0 },
    entities: {},
    downloads: {},
    index: { files: 0, bytes: 0 },
  });

  it("sorts files into entity pages, downloads, index and the rest", () => {
    const size = empty();
    classify(size, "entity/ofac-sdn/7157/index.html", 100);
    classify(size, "entity/ofac-sdn/7158/index.html", 50);
    classify(size, "data/ofac-sdn/entities.json", 1000);
    classify(size, "data/ofac-sdn/index.html", 30);
    classify(size, "data/index.html", 20);
    classify(size, "search/names.abc.json", 400);
    classify(size, "index.html", 10);
    expect(size).toEqual({
      total: { files: 7, bytes: 1610 },
      entities: { "ofac-sdn": { files: 2, bytes: 150 } },
      downloads: { "ofac-sdn": { files: 1, bytes: 1000 } },
      index: { files: 1, bytes: 400 },
    });
  });

  it("measures a directory tree", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "entity", "ofac-sdn", "1"), { recursive: true });
    await writeFile(join(dir, "entity", "ofac-sdn", "1", "index.html"), "x".repeat(10));
    await writeFile(join(dir, "index.html"), "y".repeat(5));
    const size = await measureSite(dir);
    expect(size.total).toEqual({ files: 2, bytes: 15 });
    expect(size.entities["ofac-sdn"]).toEqual({ files: 1, bytes: 10 });
  });

  it("puts each list against the Pages limit, and warns from 75 %", () => {
    const size = empty();
    size.total = { files: 19_700, bytes: 266_000_000 };
    size.entities["ofac-sdn"] = { files: 19_635, bytes: 213_000_000 };
    size.downloads["ofac-sdn"] = { files: 8, bytes: 39_000_000 };
    size.index = { files: 9, bytes: 14_000_000 };
    const ok = siteReport(size, { wallMs: 41_250, peakRssMB: 612 });
    expect(PAGES_LIMIT_BYTES).toBe(1e9);
    expect(ok.level).toBe("ok");
    expect(ok.headline).toBe(
      "Site output 266.0 MB in 19,700 files: 26.6 % of the 1000.0 MB GitHub Pages limit",
    );
    expect(ok.markdown).toContain("| ofac-sdn | 19,635 | 213.0 MB | 39.0 MB | 252.0 MB | 25.2 % |");
    expect(ok.markdown).toContain("search index 14.0 MB");
    expect(ok.markdown).toContain("Room for about **2** more lists");
    expect(ok.markdown).toContain("Astro build: 41.3 s wall, peak RSS 612 MB.");

    size.total.bytes = 800_000_000;
    expect(siteReport(size).level).toBe("warning");
    size.total.bytes = 1_000_000_001;
    const over = siteReport(size);
    expect(over.level).toBe("error");
    expect(over.markdown).toContain("**Over the limit:**");
  });

  it("reads GNU time's wall time and peak memory", () => {
    const text = [
      "\tElapsed (wall clock) time (h:mm:ss or m:ss): 1:02.50",
      "\tMaximum resident set size (kbytes): 697052",
    ].join("\n");
    expect(parseGnuTime(text)).toEqual({ wallMs: 62_500, peakRssMB: 681 });
    expect(parseGnuTime("\tElapsed (wall clock) time (h:mm:ss or m:ss): 1:00:01")).toEqual({
      wallMs: 3_601_000,
    });
    expect(parseGnuTime("nothing")).toEqual({});
  });
});
