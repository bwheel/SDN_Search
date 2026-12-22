// Size of the built site against GitHub Pages' 1 GB limit (PLAN.md §12,
// §18.5.1), with the build's time and memory. Run by deploy.yml after
// `astro build`:
//
//   node pipeline/ci/site-report.ts --dist dist [--build-ms 12345]
//     [--time-log build-time.txt]
//
// Prints Markdown (also appended to $GITHUB_STEP_SUMMARY), warns from 75 % of
// the limit and exits non-zero above it, before deploy-pages would refuse it.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";

/** GitHub Pages: "Published GitHub Pages sites may be no larger than 1 GB." */
export const PAGES_LIMIT_BYTES = 1_000_000_000;
export const WARN_SHARE = 0.75;

export interface Bucket {
  files: number;
  bytes: number;
}

export interface SiteSize {
  total: Bucket;
  /** Entity pages per dataset (`entity/<dataset>/`). */
  entities: Record<string, Bucket>;
  /** Downloads per dataset (`data/<dataset>/`, files only). */
  downloads: Record<string, Bucket>;
  /** The search index (`search/`). */
  index: Bucket;
}

const add = (b: Bucket, bytes: number) => {
  b.files++;
  b.bytes += bytes;
};
const bucket = (): Bucket => ({ files: 0, bytes: 0 });

function bucketOf(map: Record<string, Bucket>, key: string): Bucket {
  const existing = map[key];
  if (existing) return existing;
  const created = bucket();
  map[key] = created;
  return created;
}

/** Sort one file (path relative to dist, `/`-separated) into the buckets. */
export function classify(size: SiteSize, path: string, bytes: number): void {
  add(size.total, bytes);
  const parts = path.split("/");
  if (parts[0] === "entity" && parts.length > 2) {
    const ds = parts[1] as string;
    add(bucketOf(size.entities, ds), bytes);
  } else if (parts[0] === "data" && parts.length === 3 && parts[2] !== "index.html") {
    const ds = parts[1] as string;
    add(bucketOf(size.downloads, ds), bytes);
  } else if (parts[0] === "search") {
    add(size.index, bytes);
  }
}

export async function measureSite(dist: string): Promise<SiteSize> {
  const size: SiteSize = { total: bucket(), entities: {}, downloads: {}, index: bucket() };
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        classify(size, relative(dist, path).split(sep).join("/"), (await stat(path)).size);
      }
    }
  };
  await walk(dist);
  return size;
}

/** Wall time and peak memory from GNU `time -v` output, when it ran. */
export function parseGnuTime(text: string): { wallMs?: number; peakRssMB?: number } {
  const out: { wallMs?: number; peakRssMB?: number } = {};
  const rss = /Maximum resident set size \(kbytes\): (\d+)/.exec(text);
  if (rss) out.peakRssMB = Math.round(Number(rss[1]) / 1024);
  const wall = /Elapsed \(wall clock\) time.*?\): ([\d:.]+)/.exec(text);
  if (wall?.[1]) {
    const parts = wall[1].split(":").map(Number);
    const seconds = parts.reduce((acc, p) => acc * 60 + p, 0);
    out.wallMs = Math.round(seconds * 1000);
  }
  return out;
}

const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const pct = (share: number) => `${(share * 100).toFixed(1)} %`;

export type Level = "ok" | "warning" | "error";

export interface SiteReport {
  level: Level;
  /** One line for a ::warning:: / ::error:: annotation, or the log. */
  headline: string;
  markdown: string;
}

export function siteReport(
  size: SiteSize,
  build: { wallMs?: number; peakRssMB?: number } = {},
  limit: number = PAGES_LIMIT_BYTES,
): SiteReport {
  const share = size.total.bytes / limit;
  const level: Level = share > 1 ? "error" : share >= WARN_SHARE ? "warning" : "ok";
  const headline = `Site output ${mb(size.total.bytes)} in ${size.total.files.toLocaleString("en-US")} files: ${pct(share)} of the ${limit / 1e9} GB GitHub Pages limit`;

  const datasets = [
    ...new Set([...Object.keys(size.entities), ...Object.keys(size.downloads)]),
  ].sort();
  const perList = datasets.map((ds) => {
    const e = size.entities[ds] ?? bucket();
    const d = size.downloads[ds] ?? bucket();
    return { ds, e, d, bytes: e.bytes + d.bytes };
  });
  const listBytes = perList.reduce((s, l) => s + l.bytes, 0);
  const shared = size.total.bytes - listBytes;
  const largest = Math.max(0, ...perList.map((l) => l.bytes));
  const headroom = largest > 0 ? Math.floor((limit - size.total.bytes) / largest) : null;

  const rows = perList.map(
    (l) =>
      `| ${l.ds} | ${l.e.files.toLocaleString("en-US")} | ${mb(l.e.bytes)} | ${mb(l.d.bytes)} | ${mb(l.bytes)} | ${pct(l.bytes / limit)} |`,
  );
  const prefix = { ok: "", warning: "**Warning:** ", error: "**Over the limit:** " }[level];
  const buildParts = [
    build.wallMs === undefined ? null : `${(build.wallMs / 1000).toFixed(1)} s wall`,
    build.peakRssMB === undefined ? null : `peak RSS ${build.peakRssMB} MB`,
  ].filter((p) => p !== null);
  const paragraphs = [
    "### Site size",
    `${prefix}${headline}.`,
    [
      "| List | Entity pages | Pages size | Downloads | List total | Share of limit |",
      "|---|---|---|---|---|---|",
      ...rows,
      `| (shared: site pages, search index ${mb(size.index.bytes)}, assets) | | | | ${mb(shared)} | ${pct(shared / limit)} |`,
    ].join("\n"),
    headroom === null
      ? null
      : `Room for about **${headroom}** more lists the size of the largest before the limit (PLAN.md §18.5.1).`,
    buildParts.length ? `Astro build: ${buildParts.join(", ")}.` : null,
  ];
  const md = `${paragraphs.filter((p) => p !== null).join("\n\n")}\n`;
  return { level, headline, markdown: md };
}

async function main() {
  const { values } = parseArgs({
    options: {
      dist: { type: "string", default: "dist" },
      "build-ms": { type: "string" },
      "time-log": { type: "string" },
    },
  });
  const timeLog = values["time-log"];
  const timing = timeLog && existsSync(timeLog) ? parseGnuTime(readFileSync(timeLog, "utf8")) : {};
  if (values["build-ms"]) timing.wallMs = Number(values["build-ms"]);
  const report = siteReport(await measureSite(values.dist), timing);

  console.log(report.markdown);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${report.markdown}\n`);
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::${report.level === "ok" ? "notice" : report.level}::${report.headline}`);
  }
  if (report.level === "error") process.exitCode = 1;
}

if (import.meta.main) await main();
