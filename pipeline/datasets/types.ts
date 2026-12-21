// The dataset adapter interface (PLAN.md §5.1). Each dataset is one module in
// pipeline/datasets/<id>/ that implements it; everything downstream (diff,
// sanity checks, exports, index, pages) loops over the registry and never
// hard-codes a dataset.

import type { Entity, SourceMeta } from "../../src/lib/schema.ts";
import type { SanityConfig } from "../sanity.ts";

/** A downloaded (or local) copy of a dataset's source file. */
export interface RawSource {
  path: string;
  sha256: string;
  bytes: number;
  lastModified?: string;
  etag?: string;
  /** ISO timestamp of the download. */
  fetchedAt: string;
}

export interface UpdateCheck {
  /** False only when the source is known to be unchanged since `prev`. */
  changed: boolean;
  /** The Last-Modified value the check saw, stored in meta.json for next time. */
  lastModified?: string;
  reason: string;
}

/** Facts about a parse, available once its entities have been consumed. */
export interface ParseInfo {
  /** The publisher's "data as of" date, YYYY-MM-DD. */
  dataAsOf: string;
  /** Raw element counts, for cross-checking against the output. */
  stats: Record<string, number>;
  /** Things worth a look that do not fail the refresh (e.g. unmapped types). */
  warnings: string[];
}

export interface ParseResult {
  /** Mapped entities, in source order, not yet validated. */
  entities: AsyncIterable<Entity>;
  /** Throws if called before `entities` has been fully consumed. */
  info(): ParseInfo;
}

/** One version of a dataset's committed fixture (see pnpm data:fixture). */
export interface FixtureVersion {
  dataAsOf: string;
  fileName: string;
  content: string;
}

export interface DatasetAdapter {
  id: string;
  title: string;
  publisher: { name: string; url: string };
  license: { name: string; url: string; attribution?: string };
  sourceUrl: string;
  /** Link to the publisher's own page for one entity. */
  officialRecordUrl(sourceId: string): string;
  /** What the site behind officialRecordUrl is called; defaults to the publisher's name. */
  officialRecordName?: string;
  /** Cheap check (HEAD / conditional GET) for a newer source than `prev`. */
  checkForUpdate(prev: SourceMeta | null): Promise<UpdateCheck>;
  /** Stream the source to a file in `dir`. */
  fetch(dir: string): Promise<RawSource>;
  /** Streaming parse of a source file into entities. */
  parse(raw: RawSource): ParseResult;
  /** Versions of a small committed fixture, oldest first. */
  fixture?(): Promise<FixtureVersion[]>;
  /** Per-dataset overrides of the sanity-check thresholds. */
  sanity?: Partial<SanityConfig>;
}
