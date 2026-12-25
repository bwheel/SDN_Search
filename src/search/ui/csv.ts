// CSV export of the current results. Built in the
// browser from the results already on the page: nothing is sent anywhere.
//
// The format follows the downloads (src/lib/downloads.ts): UTF-8 without a
// byte-order mark, CRLF line endings, RFC 4180 quoting, lists joined with
// "; ". On top, text cells that a spreadsheet would read as a formula
// (starting with = + - @, a tab or a carriage return) get a leading
// apostrophe, as OWASP advises for files people open in Excel. The downloads
// keep such cells as they are, because they are data files.

import { MULTI_SEPARATOR } from "../../lib/downloads.ts";
import type { SearchResult } from "../engine.ts";
import { KIND_LABELS, matchLabel, SCORE_LABELS } from "./labels.ts";

export interface CsvContext {
  /** Absolute URL of the site root, ending in "/", for entity links. */
  siteUrl: string;
  /** Data date per dataset id. */
  dataAsOf: Record<string, string>;
}

export const RESULT_COLUMNS = [
  "rank",
  "score",
  "label",
  "name",
  "kind",
  "programs",
  "countries",
  "listed_on",
  "matched_field",
  "matched_text",
  "match_detail",
  "entity_id",
  "dataset",
  "data_as_of",
  "url",
] as const;

/** A CSV field, quoted when needed (as csvField in src/lib/downloads.ts). */
export function csvCell(value: string | number | undefined): string {
  if (value === undefined) return "";
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const record = (values: readonly (string | number | undefined)[]) =>
  `${values.map(csvCell).join(",")}\r\n`;

/** The entity page for a result. */
export const entityPath = (dataset: string, sourceId: string): string =>
  `entity/${encodeURIComponent(dataset)}/${encodeURIComponent(sourceId)}/`;

export function resultsCsv(results: readonly SearchResult[], context: CsvContext): string {
  let out = record(RESULT_COLUMNS);
  results.forEach((r, i) => {
    const e = r.entity;
    out += record([
      i + 1,
      r.score,
      SCORE_LABELS[r.label],
      e.name,
      KIND_LABELS[e.kind] ?? e.kind,
      e.programs.join(MULTI_SEPARATOR),
      e.countries.join(MULTI_SEPARATOR),
      e.listedOn,
      r.match.field,
      r.match.text,
      matchLabel(r.match),
      e.id,
      e.dataset,
      context.dataAsOf[e.dataset],
      context.siteUrl + entityPath(e.dataset, e.sourceId),
    ]);
  });
  return out;
}

/** "sanctions-search-vladimir-putin-2026-12-18.csv" */
export function csvFileName(query: string, dataAsOf: string): string {
  const slug = query
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `sanctions-search-${slug || "results"}${dataAsOf ? `-${dataAsOf}` : ""}.csv`;
}
