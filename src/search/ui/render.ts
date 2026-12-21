// Rendering one search result (PLAN.md §6 match explanation): name linking to
// the entity page, score with its label in words, type, programs, countries,
// listing date, and what matched with the matching words highlighted.
//
// Built with textContent only, never innerHTML: names, addresses and remarks
// are third-party text.

import { formatDate } from "../../lib/format.ts";
import type { SearchResult } from "../engine.ts";
import { entityPath } from "./csv.ts";
import { KIND_LABELS, matchLabel, SCORE_LABELS } from "./labels.ts";
import { pieces, snippet } from "./text.ts";

export interface RenderContext {
  /** Site base path, e.g. "/SDN_Search/". */
  base: string;
  /** Absolute site URL, for the printed link. */
  siteUrl: string;
  countryName: (code: string) => string;
}

/** Countries shown per result before "and N more". */
const MAX_COUNTRIES = 4;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Text with <mark> around the highlighted ranges. */
export function highlighted(
  text: string,
  ranges: readonly (readonly [number, number])[],
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const piece of pieces(text, ranges)) {
    fragment.append(piece.mark ? el("mark", undefined, piece.text) : piece.text);
  }
  return fragment;
}

function countryList(codes: readonly string[], name: (code: string) => string): string {
  const names = codes.map(name);
  if (names.length <= MAX_COUNTRIES) return names.join(", ");
  return `${names.slice(0, MAX_COUNTRIES - 1).join(", ")} and ${names.length - MAX_COUNTRIES + 1} more`;
}

export function renderResult(
  result: SearchResult,
  index: number,
  ctx: RenderContext,
): HTMLLIElement {
  const { entity, match } = result;
  const id = `result-${index + 1}`;
  const path = entityPath(entity.dataset, entity.sourceId);

  const item = el("li", `result score-${result.label}`);

  const head = el("div", "result-head");
  const heading = el("h3", "result-name");
  const link = el("a", "result-link", entity.name);
  link.href = ctx.base + path;
  link.id = id;
  link.dir = "auto";
  link.setAttribute("aria-describedby", `${id}-score ${id}-match`);
  heading.append(link);

  const score = el("p", "score");
  score.id = `${id}-score`;
  score.append(
    el("span", "visually-hidden", "Score "),
    el("span", "score-value", String(result.score)),
    " ",
    el("span", "score-label", SCORE_LABELS[result.label]),
  );
  head.append(heading, score);

  const meta = el("p", "result-meta");
  const parts = [
    KIND_LABELS[entity.kind] ?? entity.kind,
    entity.programs.join(", "),
    countryList(entity.countries, ctx.countryName),
    entity.listedOn ? `Listed ${formatDate(entity.listedOn)}` : "",
  ].filter(Boolean);
  parts.forEach((part, i) => {
    if (i > 0) {
      const sep = el("span", "sep", " · ");
      sep.setAttribute("aria-hidden", "true");
      meta.append(sep);
    }
    meta.append(el("span", undefined, part));
  });

  const explain = el("p", "result-match");
  explain.id = `${id}-match`;
  const cut =
    match.field === "remarks" || match.field === "address"
      ? snippet(match.text, match.ranges)
      : null;
  const text = el("span", "match-text");
  text.dir = "auto";
  if (cut) {
    text.append(cut.before ? "…" : "", highlighted(cut.text, cut.ranges), cut.after ? "…" : "");
  } else {
    text.append(highlighted(match.text, match.ranges));
  }
  explain.append(el("span", "match-label", `Matched ${matchLabel(match)}:`), " ", text);

  const url = el("p", "result-url print-only", ctx.siteUrl + path);

  item.append(head, meta, explain, url);
  return item;
}
