// SPIKE: measures tier-1 index download + deserialize in a Web Worker and
// query latency, in headless Chromium, with and without mobile throttling.
// Index files are served gzip-encoded, as GitHub Pages serves them.
//
// Usage: node spike/bench-worker.ts [indexDir] [runs]

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const indexDir = process.argv[2] ?? "data/spike/index";
const runs = Number(process.argv[3] ?? 3);

const routes: Record<string, { file: string; type: string; gzip?: boolean }> = {
  "/": { file: "spike/bench/index.html", type: "text/html" },
  "/core.js": { file: "spike/bench/core.js", type: "text/javascript" },
  "/worker.js": { file: "spike/bench/worker.js", type: "text/javascript" },
  "/minisearch.js": { file: "node_modules/minisearch/dist/es/index.js", type: "text/javascript" },
};
for (const f of ["names-index.json", "summary.json", "ids.json", "places-index.json"]) {
  routes[`/index/${f}`] = { file: join(indexDir, `${f}.gz`), type: "application/json", gzip: true };
}

const server = createServer((req, res) => {
  const route = routes[new URL(req.url ?? "/", "http://x").pathname];
  if (!route) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "content-type": route.type,
    "cache-control": "no-store",
    ...(route.gzip ? { "content-encoding": "gzip" } : {}),
  });
  res.end(readFileSync(route.file));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// Lighthouse's default mobile profile: "Slow 4G" (1.6 Mbps, 150 ms RTT) and 4× CPU slowdown.
const profiles = [
  { name: "desktop (no throttling)", net: null, cpu: 1 },
  {
    name: "mobile (Slow 4G + 4x CPU)",
    net: { latency: 150, down: 1.6e6 / 8, up: 750e3 / 8 },
    cpu: 4,
  },
];

const browser = await chromium.launch();
const results: unknown[] = [];
for (const profile of profiles) {
  for (const mode of ["worker", "main"]) {
    for (let i = 0; i < runs; i++) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      if (profile.net) {
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: profile.net.latency,
          downloadThroughput: profile.net.down,
          uploadThroughput: profile.net.up,
        });
      }
      if (profile.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
      await page.goto(`${base}/?mode=${mode}`);
      await page.waitForFunction(() => (window as unknown as { __done?: unknown }).__done, null, {
        timeout: 600_000,
      });
      const done = await page.evaluate(() => (window as unknown as { __done: unknown }).__done);
      results.push({ profile: profile.name, mode, run: i + 1, ...(done as object) });
      await context.close();
    }
  }
}
await browser.close();
server.close();

type Run = {
  profile: string;
  mode: string;
  ok: boolean;
  error?: string;
  result: {
    tier1: Record<string, number>;
    firstQueryMs: number;
    queries: Record<string, number>;
    tier2: Record<string, number>;
    perQuery: Record<string, unknown>;
  };
};
const typed = results as Run[];
const failed = typed.filter((r) => !r.ok);
if (failed.length) console.error(failed);

const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const table = [];
for (const p of profiles) {
  for (const mode of ["worker", "main"]) {
    const rs = typed
      .filter((r) => r.ok && r.profile === p.name && r.mode === mode)
      .map((r) => r.result);
    if (!rs.length) continue;
    table.push({
      profile: p.name,
      mode,
      t1DownloadMs: med(rs.map((r) => r.tier1.downloadMs ?? 0)),
      t1ParseSummaryMs: med(rs.map((r) => r.tier1.parseSummaryMs ?? 0)),
      t1LoadIndexMs: med(rs.map((r) => r.tier1.loadIndexMs ?? 0)),
      t1ReadyMs: med(rs.map((r) => r.tier1.readyMs ?? 0)),
      firstQueryMs: med(rs.map((r) => r.firstQueryMs)),
      queryMedianMs: med(rs.map((r) => r.queries.medianMs ?? 0)),
      queryP95Ms: med(rs.map((r) => r.queries.p95Ms ?? 0)),
      queryMaxMs: med(rs.map((r) => r.queries.maxMs ?? 0)),
      t2DownloadMs: med(rs.map((r) => r.tier2.downloadMs ?? 0)),
      t2LoadMs: med(rs.map((r) => r.tier2.loadMs ?? 0)),
    });
  }
}
console.table(table);
const sample = typed.find((r) => r.ok && r.mode === "worker" && r.profile === profiles[0]?.name);
console.log(JSON.stringify(sample?.result.perQuery, null, 1));
