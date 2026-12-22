// The search index files (PLAN.md §6), written by pipeline/build-index.ts and
// read by src/search/engine.ts. Rows are tuples, not objects, to keep the
// files small; the types below name each position.
//
// Tier 1, loaded with the page:
//   summary.<hash>.json   entity summaries, the per-name table, word frequencies
//   names.<hash>.json     MiniSearch index over every name (+ transliteration)
// Tier 2, loaded in the background right after:
//   ids.<hash>.json       exact identifier lookup
//   places.<hash>.json    addresses and remarks: text table + MiniSearch index
// On demand, only when a query has non-Latin letters:
//   translit-<group>.<hash>.json  transliteration tables (see normalize.ts)
// And manifest.json, which names the files above.

import type { EntityKind, NameType } from "../lib/schema.ts";

/** Bump when a file's shape changes, so a stale page refuses a new index. */
export const INDEX_FORMAT = 1;

/**
 * MiniSearch options for both indexes. Text is normalized before it reaches
 * MiniSearch, so tokens are just the space-separated words.
 */
export const MINISEARCH_OPTIONS = {
  fields: ["t"],
  idField: "id",
  tokenize: (text: string) => text.split(" "),
  processTerm: (term: string) => term || null,
};

/** A MiniSearch document: id is the row number in the matching table. */
export interface IndexDoc {
  id: number;
  t: string;
}

/** [datasetIndex, sourceId, name, kindIndex, programIndexes, countries ("IR RU"), listedOn ("" if none)] */
export type EntityRow = [number, string, string, number, number[], string, string];

/** [entityIndex, nameTypeIndex, weak (0 | 1), display name, transliteration ("" if none)] */
export type NameRow = [number, number, 0 | 1, string, string];

/** [entityIndex, field (0 address, 1 remarks), text as the source writes it] */
export type PlaceRow = [number, 0 | 1, string];

/** [entityIndex, identifier type index, number as the source writes it] */
export type IdRow = [number, number, string];

export interface DatasetInfo {
  id: string;
  title: string;
  dataAsOf: string;
  /** sha256 of the source file the snapshot came from (meta.json), so the site build can tell a stale index. */
  sha256?: string;
}

export interface SummaryFile {
  format: number;
  datasets: DatasetInfo[];
  kinds: EntityKind[];
  nameTypes: NameType[];
  programs: string[];
  entities: EntityRow[];
  names: NameRow[];
  /** How many name rows use each common word (only words in ≥ COMMON_MIN_DF rows). */
  common: Record<string, number>;
}

export interface IdsFile {
  format: number;
  types: string[];
  /** normalizeIdentifier(number) → every entity with that number. */
  ids: Record<string, IdRow[]>;
}

export interface PlacesFile {
  format: number;
  rows: PlaceRow[];
  /** Word frequencies over the rows, as in SummaryFile.common. */
  common: Record<string, number>;
  /** A serialized MiniSearch index (MiniSearch.loadJS). */
  index: unknown;
}

/** A word that appears in fewer rows than this is "rare" and left out of `common`. */
export const COMMON_MIN_DF = 5;

export interface IndexFileInfo {
  /** Path relative to the manifest. */
  path: string;
  bytes: number;
  gzipBytes: number;
}

export interface Manifest {
  format: number;
  generatedAt: string;
  datasets: DatasetInfo[];
  entityCount: number;
  tier1: { summary: IndexFileInfo; names: IndexFileInfo };
  tier2: { ids: IndexFileInfo; places: IndexFileInfo };
  translit: Record<string, IndexFileInfo>;
}
