// Search benchmark in headless Chromium: tier load times, first result and
// query latency, with the index served gzip-encoded as GitHub Pages serves
// it. Profiles:
//   desktop / worker   the real path (SearchClient → worker), no throttling
//   desktop / main     the same work on the main thread, for comparison
//   mobile / main      Lighthouse's mobile profile: Slow 4G (1.6 Mbps, 150 ms
//                      RTT) and 4× CPU slowdown. DevTools throttling does not
//                      reach workers (PLAN.md §13.3), so this runs on the
//                      main thread as a proxy.
//
// Usage: pnpm bench:search [--index data/index] [--runs 3]
// Needs a built index (pnpm index:build) and Chromium
// (pnpm exec playwright install chromium).

import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { build } from "vite";
import { DATA_DIR, REPO_ROOT } from "../../pipeline/paths.ts";
import { GOLDEN } from "../golden/queries.ts";

const { values } = parseArgs({
  options: { index: { type: "string" }, runs: { type: "string" } },
});
const indexDir = resolve(values.index ?? join(DATA_DIR, "index"));
const runs = Number(values.runs ?? 3);
const outDir = join(DATA_DIR, "bench", "dist");

// ── Bundle the page and the worker as the site will (Vite) ────────────────
await build({
  root: join(REPO_ROOT, "tests/bench"),
  logLevel: "warn",
  build: { outDir, emptyOutDir: true, target: "es2024" },
});
const assets = await readdir(join(outDir, "assets"));
const bundle = assets.map((f) => {
  const bytes = readFileSync(join(outDir, "assets", f));
  return {
    file: f,
    kB: +(bytes.length / 1e3).toFixed(1),
    gzipKB: +(gzipSync(bytes).length / 1e3).toFixed(1),
  };
});

// ── Serve it, with the index gzip-encoded ─────────────────────────────────
const queries = [...GOLDEN.map((g) => g.q), "a", "al", "kim", "mohammed", "co ltd"];
const gz = new Map<string, Buffer>();
const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
};
const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  try {
    if (path === "/queries.json") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(queries));
    } else if (path.startsWith("/index/")) {
      const file = join(indexDir, path.slice("/index/".length));
      let body = gz.get(file);
      if (!body) {
        body = gzipSync(readFileSync(file), { level: 6 });
        gz.set(file, body);
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "content-encoding": "gzip",
        "cache-control": "no-store",
      });
      res.end(body);
    } else {
      const file = join(outDir, path === "/" ? "index.html" : path);
      res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    }
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// ── Run the profiles ──────────────────────────────────────────────────────
const profiles = [
  { name: "desktop", mode: "worker", net: null, cpu: 1, repeats: 5 },
  { name: "desktop", mode: "main", net: null, cpu: 1, repeats: 5 },
  {
    name: "mobile (Slow 4G, 4× CPU)",
    mode: "main",
    net: { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 },
    cpu: 4,
    repeats: 3,
  },
] as const;

type Result = Record<string, unknown> & {
  full: {
    medianMs: number;
    p95Ms: number;
    maxMs: number;
    perQuery: Record<string, { medianMs: number }>;
  };
};
const browser = await chromium.launch();
const table: Record<string, unknown>[] = [];
const samples: Record<string, unknown> = {};
for (const profile of profiles) {
  const results: Result[] = [];
  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (profile.net) {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, ...profile.net });
    }
    if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    await page.goto(`${base}/?mode=${profile.mode}&repeats=${profile.repeats}`);
    await page.waitForFunction(() => (window as unknown as { __done?: unknown }).__done, null, {
      timeout: 900_000,
    });
    const done = (await page.evaluate(() => (window as unknown as { __done: unknown }).__done)) as {
      ok: boolean;
      error?: string;
      result: Result;
    };
    if (!done.ok) throw new Error(`${profile.name}/${profile.mode}: ${done.error}`);
    results.push(done.result);
    await context.close();
  }
  const med = (pick: (r: Result) => unknown) => {
    const xs = results.map((r) => Number(pick(r) ?? 0)).sort((a, b) => a - b);
    return Math.round((xs[Math.floor(xs.length / 2)] ?? 0) * 10) / 10;
  };
  const row: Record<string, unknown> = { profile: profile.name, mode: profile.mode };
  if (profile.mode === "worker") {
    row.namesReadyMs = med((r) => r.namesReadyMs);
    row.firstResultMs = med((r) => r.firstResultMs);
    row.detailsReadyMs = med((r) => r.detailsReadyMs);
    row.t1DownloadMs = med(
      (r) => (r.timings as { tier1: { downloadMs: number } }).tier1.downloadMs,
    );
    row.t1LoadMs = med((r) => (r.timings as { tier1: { loadMs: number } }).tier1.loadMs);
    row.t2LoadMs = med((r) => (r.timings as { tier2: { loadMs: number } }).tier2.loadMs);
  } else {
    row.namesReadyMs = med((r) => r.namesReadyMs);
    row.t1DownloadMs = med((r) => (r.tier1 as { downloadMs: number }).downloadMs);
    row.t1LoadMs = med((r) => (r.tier1 as { loadMs: number }).loadMs);
    row.firstQueryMs = med((r) => r.firstQueryMs);
    row.t2LoadMs = med((r) => r.tier2LoadMs);
    row.t2DownloadMs = med((r) => (r.tier2 as { downloadMs: number }).downloadMs);
    row.tier1QueryMedianMs = med((r) => (r.tier1Queries as { medianMs: number }).medianMs);
  }
  row.queryMedianMs = med((r) => r.full.medianMs);
  row.queryP95Ms = med((r) => r.full.p95Ms);
  row.queryMaxMs = med((r) => r.full.maxMs);
  table.push(row);
  const slowest = Object.entries(results[0]?.full.perQuery ?? {})
    .sort((a, b) => b[1].medianMs - a[1].medianMs)
    .slice(0, 5)
    .map(([q, x]) => `${q} (${x.medianMs.toFixed(1)} ms)`);
  samples[`${profile.name}/${profile.mode}`] = slowest;
}
await browser.close();
server.close();

console.log(`${queries.length} queries, ${runs} runs per profile (medians)`);
console.table(bundle);
for (const row of table) console.log(row);
console.log("slowest queries:", samples);
