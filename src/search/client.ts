// The page side of search (PLAN.md §6): starts the worker, reports loading
// status, and turns searches into promises. Phase 4's search UI uses this.
//
//   const client = new SearchClient({
//     manifestUrl: `${import.meta.env.BASE_URL}search/manifest.json`,
//     onStatus: (s) => …,           // names / details: loading → ready
//   });
//   const response = await client.search("vladimir putin", { minScore: 80 });
//
// When searches overlap (typing), only the newest is answered; older ones
// reject with SupersededError, which the UI can ignore.

import type { SearchOptions, SearchResponse } from "./engine.ts";
import type { Manifest } from "./format.ts";
import type { SearchStatus, WorkerRequest, WorkerResponse } from "./protocol.ts";

export type { SearchStatus } from "./protocol.ts";

export class SupersededError extends Error {
  constructor() {
    super("superseded by a newer search");
    this.name = "SupersededError";
  }
}

export interface SearchClientOptions {
  /** URL of the index's manifest.json; the index files are relative to it. */
  manifestUrl: string | URL;
  /** The manifest, if the page embedded it at build time. */
  manifest?: Manifest;
  /** Called on every status change. */
  onStatus?: (status: SearchStatus) => void;
  /** A worker to use instead of starting one (tests). */
  worker?: Worker;
}

/** Start the search worker. Vite bundles it from this URL pattern. */
export function startSearchWorker(): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
    name: "search",
  });
}

interface Pending {
  resolve: (response: SearchResponse) => void;
  reject: (error: Error) => void;
}

export class SearchClient {
  private worker: Worker;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private statusListener?: (status: SearchStatus) => void;
  status: SearchStatus = { names: "idle", details: "idle", timings: {} };

  constructor(options: SearchClientOptions) {
    this.worker = options.worker ?? startSearchWorker();
    this.statusListener = options.onStatus;
    this.worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) =>
      this.receive(event.data),
    );
    this.worker.addEventListener("error", (event) => {
      this.status = { ...this.status, names: "error", error: event.message };
      this.statusListener?.(this.status);
      for (const p of this.pending.values()) p.reject(new Error(event.message));
      this.pending.clear();
    });
    const manifestUrl = new URL(options.manifestUrl, globalThis.location?.href).href;
    this.send({
      type: "init",
      manifestUrl,
      ...(options.manifest ? { manifest: options.manifest } : {}),
    });
  }

  /** Search. Resolves once names are loaded; rejects with SupersededError if a newer search overtook it. */
  search(query: string, options?: SearchOptions): Promise<SearchResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ type: "search", id, query, ...(options ? { options } : {}) });
    });
  }

  terminate(): void {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("search client terminated"));
    this.pending.clear();
  }

  private send(message: WorkerRequest) {
    this.worker.postMessage(message);
  }

  private receive(message: WorkerResponse) {
    if (message.type === "status") {
      this.status = message.status;
      this.statusListener?.(message.status);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.type === "result") pending.resolve(message.response);
    else if (message.type === "superseded") pending.reject(new SupersededError());
    else pending.reject(new Error(message.message));
  }
}
