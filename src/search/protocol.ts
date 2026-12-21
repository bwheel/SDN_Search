// Messages between the page (client.ts) and the search worker (worker.ts).

import type { SearchOptions, SearchResponse } from "./engine.ts";
import type { DatasetInfo, Manifest } from "./format.ts";
import type { LoadTimings } from "./load.ts";

export type TierState = "idle" | "loading" | "ready" | "error";

/** What the UI shows while loading (§6: "searching names; addresses & remarks loading…"). */
export interface SearchStatus {
  /** Tier 1: names. Searches wait for it. */
  names: TierState;
  /** Tier 2: identifiers, addresses, remarks. Searches before it is ready cover names only. */
  details: TierState;
  error?: string;
  /** While names load: bytes received of the tier-1 total (after HTTP decompression). */
  progress?: { loaded: number; total: number };
  datasets?: DatasetInfo[];
  entityCount?: number;
  timings: { tier1?: LoadTimings; tier2?: LoadTimings };
}

export type WorkerRequest =
  | {
      type: "init";
      /** URL of manifest.json; the index files are relative to it. */
      manifestUrl: string;
      /** The manifest itself, if the page embedded it at build time (saves a request). */
      manifest?: Manifest;
    }
  | { type: "search"; id: number; query: string; options?: SearchOptions };

export type WorkerResponse =
  | { type: "status"; status: SearchStatus }
  | { type: "result"; id: number; response: SearchResponse }
  /** A newer search arrived before this one ran; it was skipped. */
  | { type: "superseded"; id: number }
  | { type: "error"; id: number; message: string };
