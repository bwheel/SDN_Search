// Browser side of the search benchmark (tests/bench/search-bench.ts).
//
// ?mode=worker  the real path: SearchClient → worker.ts (tiered loading)
// ?mode=main    the same loading and engine on the main thread, where
//               DevTools CPU throttling applies (it does not reach workers)
//
// Times tier 1 and tier 2 ready, the first query, and every query in
// /queries.json; posts the result to window.__done.

import { SearchClient } from "../../src/search/client.ts";
import { SearchEngine, type SearchResponse } from "../../src/search/engine.ts";
import { fetchManifest, loadTier1, loadTier2, loadTranslit } from "../../src/search/load.ts";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") ?? "worker";
const repeats = Number(params.get("repeats") ?? 5);
const manifestUrl = new URL("/index/manifest.json", location.href);

const show = (result: unknown) => {
  (window as unknown as { __done: unknown }).__done = result;
  const out = document.getElementById("out");
  if (out) out.textContent = JSON.stringify(result, null, 2);
};

type Run = (query: string) => Promise<SearchResponse>;

async function timeQueries(queries: string[], run: Run) {
  const perQuery: Record<string, { medianMs: number; engineMs: number; total: number }> = {};
  const all: number[] = [];
  for (const q of queries) {
    await run(q); // warm-up (and transliteration tables, if the query needs them)
    const times: number[] = [];
    let last: SearchResponse | undefined;
    for (let i = 0; i < repeats; i++) {
      const t = performance.now();
      last = await run(q);
      times.push(performance.now() - t);
    }
    all.push(...times);
    perQuery[q] = { medianMs: median(times), engineMs: last?.ms ?? 0, total: last?.total ?? 0 };
  }
  return { medianMs: median(all), p95Ms: percentile(all, 95), maxMs: Math.max(...all), perQuery };
}

async function runMain(queries: string[]) {
  const t0 = performance.now();
  const manifest = await fetchManifest(manifestUrl);
  const engine = new SearchEngine();
  const tier1 = await loadTier1(engine, manifest, manifestUrl);
  const namesReadyMs = performance.now() - t0;
  const f = performance.now();
  engine.search("vladimir putin");
  const firstQueryMs = performance.now() - f;
  const tier1Queries = await timeQueries(queries.slice(0, 20), async (q) => engine.search(q));
  const t2 = performance.now();
  const tier2 = await loadTier2(engine, manifest, manifestUrl);
  const tier2LoadMs = performance.now() - t2;
  const inFlight = new Map<string, Promise<void>>();
  const full = await timeQueries(queries, async (q) => {
    await loadTranslit(engine, manifest, manifestUrl, q, inFlight);
    return engine.search(q);
  });
  return { namesReadyMs, firstQueryMs, tier1, tier2, tier2LoadMs, tier1Queries, full };
}

async function runWorker(queries: string[]) {
  const t0 = performance.now();
  let namesReadyMs = 0;
  let detailsReadyMs = 0;
  const detailsReady = new Promise<void>((resolve) => {
    const client = new SearchClient({
      manifestUrl,
      onStatus: (s) => {
        if (s.names === "ready" && !namesReadyMs) namesReadyMs = performance.now() - t0;
        if (s.details === "ready" && !detailsReadyMs) {
          detailsReadyMs = performance.now() - t0;
          resolve();
        }
      },
    });
    (window as unknown as { client: SearchClient }).client = client;
  });
  const client = (window as unknown as { client: SearchClient }).client;
  await client.search("vladimir putin"); // waits for tier 1
  const firstResultMs = performance.now() - t0;
  await detailsReady;
  const full = await timeQueries(queries, (q) => client.search(q));
  return {
    namesReadyMs,
    firstResultMs,
    detailsReadyMs,
    timings: client.status.timings,
    full,
  };
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}
function percentile(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))] ?? 0;
}

const queries = (await (await fetch("/queries.json")).json()) as string[];
(mode === "main" ? runMain(queries) : runWorker(queries)).then(
  (result) => show({ ok: true, mode, result }),
  (error) => show({ ok: false, mode, error: String(error?.stack ?? error) }),
);
