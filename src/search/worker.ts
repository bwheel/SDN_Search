// The search Web Worker (PLAN.md §6): loads the prebuilt index in tiers and
// answers searches, so typing never waits on the main thread. Started by
// client.ts; the protocol is in protocol.ts.
//
// Tier 1 (names) loads on init; tier 2 (identifiers, addresses, remarks)
// right after, in the background. Searches wait for tier 1 only. A search
// overtaken by a newer one before it runs is skipped ("superseded"), so fast
// typing does not queue up work.

import { SearchEngine, type SearchOptions } from "./engine.ts";
import type { Manifest } from "./format.ts";
import { fetchManifest, loadTier1, loadTier2, loadTranslit } from "./load.ts";
import type { SearchStatus, WorkerRequest, WorkerResponse } from "./protocol.ts";

/** The parts of DedicatedWorkerGlobalScope used here (the DOM lib types `self` as Window). */
interface WorkerScope {
  postMessage(message: WorkerResponse): void;
  addEventListener(type: "message", listener: (event: MessageEvent<WorkerRequest>) => void): void;
}
const scope = self as unknown as WorkerScope;

const engine = new SearchEngine();
const status: SearchStatus = { names: "idle", details: "idle", timings: {} };
const translitInFlight = new Map<string, Promise<void>>();
let ready: Promise<{ manifest: Manifest; base: URL }> | null = null;
let latestSearch = -1;

const post = (message: WorkerResponse) => scope.postMessage(message);
const postStatus = () => post({ type: "status", status: structuredClone(status) });
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Load tier 1, resolve, then load tier 2 in the background. */
function init(manifestUrl: string, embedded?: Manifest) {
  status.names = "loading";
  postStatus();
  // The client sends an absolute URL; files are resolved against it.
  const base = new URL(manifestUrl);
  const tier1 = (async () => {
    const manifest = embedded ?? (await fetchManifest(base));
    status.datasets = manifest.datasets;
    status.entityCount = manifest.entityCount;
    // Report progress in whole percent, so a slow download posts ~100 updates at most.
    let shown = -1;
    status.timings.tier1 = await loadTier1(engine, manifest, base, (loaded, total) => {
      const percent = Math.floor((loaded / total) * 100);
      if (percent === shown) return;
      shown = percent;
      status.progress = { loaded, total };
      postStatus();
    });
    delete status.progress;
    status.names = "ready";
    status.details = "loading";
    postStatus();
    return { manifest, base };
  })();
  tier1.then(
    async ({ manifest }) => {
      try {
        status.timings.tier2 = await loadTier2(engine, manifest, base);
        status.details = "ready";
      } catch (error) {
        status.details = "error";
        status.error = errorText(error);
      }
      postStatus();
    },
    (error) => {
      status.names = "error";
      status.error = errorText(error);
      postStatus();
    },
  );
  return tier1;
}

/** Let queued messages run, so a newer search can supersede this one. */
const yieldToQueue = () => new Promise((resolve) => setTimeout(resolve, 0));

async function search(id: number, query: string, options?: SearchOptions) {
  latestSearch = id;
  try {
    if (!ready) throw new Error("search worker not initialized");
    const { manifest, base } = await ready;
    await loadTranslit(engine, manifest, base, query, translitInFlight);
    await yieldToQueue();
    if (id !== latestSearch) {
      post({ type: "superseded", id });
      return;
    }
    post({ type: "result", id, response: engine.search(query, options) });
  } catch (error) {
    post({ type: "error", id, message: errorText(error) });
  }
}

scope.addEventListener("message", (event) => {
  const message = event.data;
  if (message.type === "init") {
    ready ??= init(message.manifestUrl, message.manifest);
  } else if (message.type === "search") {
    void search(message.id, message.query, message.options);
  }
});
