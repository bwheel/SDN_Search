// The real search page in headless Chromium: time from navigation to
// "names searchable" and to the first result on screen, read from the
// performance marks the page sets (sss:names-ready, sss:first-result).
// The built site (dist/) is served gzip-encoded, as GitHub Pages serves it.
//
// Profiles:
//   desktop          no throttling
//   slow 4G (server) the server itself throttles every response to Slow 4G
//                    (1.6 Mbps shared by all responses, 150 ms before each
//                    response starts), so the worker's index downloads are
//                    throttled too. DevTools throttling does not reach
//                    workers (PLAN.md §13.3), so this is the only way to slow
//                    the real path down. The page's main thread also gets 4×
//                    CPU throttling; the worker runs at full speed.
// For the main-thread Slow 4G + 4× CPU proxy of PLAN.md §15.5, use
// `pnpm bench:search`.
//
// Usage: pnpm build && pnpm bench:page [--dist dist] [--runs 5] [--query "vladimir putin"]

import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const { values } = parseArgs({
  options: {
    dist: { type: "string", default: "dist" },
    runs: { type: "string", default: "5" },
    query: { type: "string", default: "vladimir putin" },
  },
});
const dist = resolve(values.dist as string);
const runs = Number(values.runs);
const BASE = "/SDN_Search/";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const COMPRESS = new Set([".html", ".js", ".css", ".json", ".svg", ".webmanifest"]);
const cache = new Map<string, Buffer>();

interface Throttle {
  /** Bytes per second, shared by all responses. */
  bytesPerSecond: number;
  /** Delay before a response starts (ms). */
  latencyMs: number;
}
let throttle: Throttle | null = null;
/** When the shared link is next free (ms, performance.now()). */
let linkFreeAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(res: ServerResponse, body: Buffer) {
  if (!throttle) {
    res.end(body);
    return;
  }
  await sleep(throttle.latencyMs);
  const chunk = 16 * 1024;
  for (let at = 0; at < body.length; at += chunk) {
    const part = body.subarray(at, at + chunk);
    const start = Math.max(performance.now(), linkFreeAt);
    linkFreeAt = start + (part.length / throttle.bytesPerSecond) * 1000;
    await sleep(linkFreeAt - performance.now());
    res.write(part);
  }
  res.end();
}

const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (!path.startsWith(BASE)) return void res.writeHead(404).end();
  path = path.slice(BASE.length);
  if (path === "" || path.endsWith("/")) path += "index.html";
  const file = join(dist, path);
  const ext = extname(file);
  let body = cache.get(file);
  try {
    if (!body) {
      const raw = readFileSync(file);
      body = COMPRESS.has(ext) ? gzipSync(raw, { level: 6 }) : raw;
      cache.set(file, body);
    }
  } catch {
    return void res.writeHead(404).end();
  }
  res.writeHead(200, {
    "content-type": TYPES[ext] ?? "application/octet-stream",
    ...(COMPRESS.has(ext) ? { "content-encoding": "gzip" } : {}),
    "cache-control": "no-store",
  });
  void send(res, body);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const profiles = [
  { name: "desktop", throttle: null, cpu: 1 },
  {
    name: "slow 4G (server-throttled), 4× CPU on the main thread",
    throttle: { bytesPerSecond: 1.6e6 / 8, latencyMs: 150 },
    cpu: 4,
  },
] as const;

const browser = await chromium.launch();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? Number.NaN;
};
const fragment = new URLSearchParams({ q: values.query as string }).toString();

for (const profile of profiles) {
  throttle = profile.throttle;
  const rows: Record<string, number>[] = [];
  for (let i = 0; i < runs; i++) {
    linkFreeAt = 0;
    const context = await browser.newContext();
    const page = await context.newPage();
    if (profile.cpu > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    }
    await page.goto(`${origin}${BASE}#${fragment}`, { waitUntil: "load" });
    await page.waitForFunction(
      () => performance.getEntriesByName("sss:first-result").length > 0,
      null,
      {
        timeout: 120_000,
      },
    );
    await page.waitForSelector('#search-status[data-details="ready"]', { timeout: 120_000 });
    rows.push(
      await page.evaluate(() => {
        const mark = (n: string) => performance.getEntriesByName(n)[0]?.startTime ?? Number.NaN;
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
        return {
          domContentLoaded: nav.domContentLoadedEventEnd,
          load: nav.loadEventEnd,
          namesReady: mark("sss:names-ready"),
          firstResult: mark("sss:first-result"),
          detailsReady: mark("sss:details-ready"),
        };
      }),
    );
    await context.close();
  }
  const keys = Object.keys(rows[0] ?? {});
  console.log(
    `\n${profile.name}: medians of ${runs} runs (ms from navigation start), query "${values.query}"`,
  );
  console.table(
    Object.fromEntries(keys.map((k) => [k, Math.round(median(rows.map((r) => r[k] as number)))])),
  );
}
await browser.close();
server.close();
