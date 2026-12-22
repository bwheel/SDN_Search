// The search page (PLAN.md §6, §7): search box, filters, results with match
// explanations, loading / empty / error states, the address-bar state, a
// live region, keyboard shortcuts, CSV export and printing.
//
// Search state lives in the URL fragment (state.ts), never the query string,
// so searches never leave the device. History:
//   - typing: the first change after a pause in typing (Enter, leaving the
//     box, a filter change, back/forward) adds a history entry, the rest of
//     that burst of typing replaces it, so Back steps through searches
//     rather than letters;
//   - each filter change adds an entry;
//   - back/forward and hand-edited fragments arrive as popstate/hashchange.

import { formatBytes, formatCount } from "../../lib/format.ts";
import type { EntityKind } from "../../lib/schema.ts";
import { SearchClient, type SearchStatus, SupersededError } from "../client.ts";
import type { SearchResponse } from "../engine.ts";
import type { Manifest } from "../format.ts";
import { type CsvContext, csvFileName, resultsCsv } from "./csv.ts";
import { KIND_LABELS } from "./labels.ts";
import { type RenderContext, renderResult } from "./render.ts";
import {
  DEFAULT_MIN,
  EMPTY_STATE,
  hasFilters,
  migrateLegacyQuery,
  parseFragment,
  parseMin,
  type SearchState,
  sameState,
  toFragment,
} from "./state.ts";

/** Embedded in the page at build time (#search-config). */
export interface PageConfig {
  manifestUrl: string;
  manifest: Manifest;
  /** Site base path, "/SDN_Search/". */
  base: string;
  /** Absolute site URL, "https://…/SDN_Search/". */
  siteUrl: string;
}

/** Results rendered at a time; "Show more" adds the next batch. */
const PAGE_SIZE = 50;
/** Results asked of the engine: in practice all of them (rescoring caps candidates at 300 per field). */
const LIMIT = 2000;
/** Wait after a keystroke before searching, so fast typing searches once. */
const TYPING_DELAY_MS = 60;
/** Wait before announcing a result count while typing, so screen readers are not flooded. */
const ANNOUNCE_DELAY_MS = 800;
/** The minimum score the empty state offers when nothing reached the current one. */
const LOWER_MIN = 60;

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`search page: #${id} missing`);
  return node as T;
};

const plural = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;
const quoted = (q: string) => `“${q.trim()}”`;

export function startSearchPage(): void {
  // An old-style address (/?q=…) moves into the fragment before anything else.
  const migrated = migrateLegacyQuery(location);
  if (migrated) history.replaceState(history.state, "", migrated);

  const config = JSON.parse($("search-config").textContent ?? "{}") as PageConfig;
  const el = {
    form: $<HTMLFormElement>("search-form"),
    input: $<HTMLInputElement>("q"),
    filters: $<HTMLDetailsElement>("filters"),
    filterCount: $("filter-count"),
    kind: $<HTMLSelectElement>("f-kind"),
    program: $<HTMLSelectElement>("f-program"),
    country: $<HTMLSelectElement>("f-country"),
    min: $<HTMLInputElement>("f-min"),
    reset: $<HTMLButtonElement>("filters-reset"),
    status: $("search-status"),
    statusText: $("search-status-text"),
    progress: $<HTMLProgressElement>("search-progress"),
    live: $("search-live"),
    error: $("search-error"),
    errorText: $("search-error-text"),
    intro: $("search-intro"),
    results: $("results"),
    heading: $("results-heading"),
    note: $("results-note"),
    actions: $("results-actions"),
    exportCsv: $<HTMLButtonElement>("export-csv"),
    print: $<HTMLButtonElement>("print-results"),
    printSummary: $("print-summary"),
    list: $<HTMLOListElement>("results-list"),
    more: $<HTMLButtonElement>("show-more"),
    empty: $("results-empty"),
    emptyText: $("results-empty-text"),
    emptyClear: $<HTMLButtonElement>("empty-clear-filters"),
    emptyLower: $<HTMLButtonElement>("empty-lower-min"),
  };

  const optionValues = (select: HTMLSelectElement) =>
    new Set([...select.options].map((o) => o.value));
  const allowed = {
    kind: optionValues(el.kind),
    program: optionValues(el.program),
    country: optionValues(el.country),
  };
  const countryNames = new Map([...el.country.options].map((o) => [o.value, o.text]));
  const render: RenderContext = {
    base: config.base,
    siteUrl: config.siteUrl,
    countryName: (code) => countryNames.get(code) ?? code,
  };
  const csvContext: CsvContext = {
    siteUrl: config.siteUrl,
    dataAsOf: Object.fromEntries(config.manifest.datasets.map((d) => [d.id, d.dataAsOf])),
  };
  const tier1Bytes =
    config.manifest.tier1.summary.gzipBytes + config.manifest.tier1.names.gzipBytes;

  /** Drop filter values the page does not offer (e.g. a program since removed from the list). */
  const sanitize = (s: SearchState): SearchState => ({
    ...s,
    kind: allowed.kind.has(s.kind) ? s.kind : "",
    program: allowed.program.has(s.program) ? s.program : "",
    country: allowed.country.has(s.country) ? s.country : "",
  });

  let state: SearchState = sanitize(parseFragment(location.hash) ?? { ...EMPTY_STATE });
  /** True during a burst of typing, whose history entry is replaced rather than added. */
  let typing = false;
  let response: SearchResponse | null = null;
  let shown = 0;
  let searchSeq = 0;
  let typingTimer: ReturnType<typeof setTimeout> | undefined;
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  let firstResultMarked = false;
  let pendingAnnounced = false;
  /** Tier 1 failed: the error notice stays up and searches do not run. */
  let loadFailed = false;

  // ── Address bar ─────────────────────────────────────────────────────────

  const here = () => location.pathname + location.search + location.hash;
  const target = () => {
    const fragment = toFragment(state);
    return location.pathname + location.search + (fragment ? `#${fragment}` : "");
  };
  function commit(mode: "push" | "replace") {
    const next = target();
    if (next === here()) return;
    if (mode === "push") history.pushState(null, "", next);
    else history.replaceState(history.state, "", next);
  }
  // A fragment with filter values the page does not offer is cleaned up in place.
  if (location.hash && parseFragment(location.hash)) commit("replace");

  function onLocationChange() {
    const next = parseFragment(location.hash);
    typing = false;
    if (!next) return; // an in-page link such as the skip link's #main
    const clean = sanitize(next);
    if (sameState(clean, state)) return;
    state = clean;
    writeControls();
    search(true);
  }
  addEventListener("popstate", onLocationChange);
  addEventListener("hashchange", onLocationChange);

  // ── Controls ────────────────────────────────────────────────────────────

  function writeControls() {
    if (el.input.value !== state.q) el.input.value = state.q;
    el.kind.value = state.kind;
    el.program.value = state.program;
    el.country.value = state.country;
    el.min.value = String(state.min);
    updateFilterCount();
  }

  function updateFilterCount() {
    const n =
      [state.kind, state.program, state.country].filter(Boolean).length +
      (state.min !== DEFAULT_MIN ? 1 : 0);
    el.filterCount.textContent = n ? `(${n} active)` : "";
    el.reset.disabled = n === 0;
  }

  writeControls();
  if (hasFilters(state)) el.filters.open = true;

  el.input.addEventListener("input", () => {
    state = { ...state, q: el.input.value.slice(0, 200) };
    commit(typing ? "replace" : "push");
    typing = true;
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => search(false), TYPING_DELAY_MS);
  });
  el.input.addEventListener("blur", () => {
    typing = false;
  });
  el.form.addEventListener("submit", (event) => {
    event.preventDefault();
    typing = false;
    clearTimeout(typingTimer);
    search(true);
  });

  function setFilters(change: Partial<SearchState>) {
    state = { ...state, ...change };
    typing = false;
    commit("push");
    updateFilterCount();
    search(true);
  }
  el.kind.addEventListener("change", () => setFilters({ kind: el.kind.value }));
  el.program.addEventListener("change", () => setFilters({ program: el.program.value }));
  el.country.addEventListener("change", () => setFilters({ country: el.country.value }));
  el.min.addEventListener("change", () => {
    const min = parseMin(el.min.value);
    el.min.value = String(min);
    if (min !== state.min) setFilters({ min });
  });
  el.reset.addEventListener("click", () => {
    setFilters({ kind: "", program: "", country: "", min: DEFAULT_MIN });
    writeControls();
  });
  el.emptyClear.addEventListener("click", () => {
    setFilters({ kind: "", program: "", country: "" });
    writeControls();
  });
  el.emptyLower.addEventListener("click", () => {
    setFilters({ min: LOWER_MIN });
    writeControls();
  });

  // ── Status ──────────────────────────────────────────────────────────────

  function showStatus(status: SearchStatus) {
    el.status.dataset.names = status.names;
    el.status.dataset.details = status.details;
    const loading = status.names === "idle" || status.names === "loading";
    el.progress.hidden = !loading;
    if (status.names === "error") {
      el.status.hidden = true;
      el.error.hidden = false;
      el.errorText.textContent = `The search index could not be loaded${status.error ? ` (${status.error})` : ""}. Check your connection and reload the page.`;
      return;
    }
    el.status.hidden = false;
    if (loading) {
      const p = status.progress;
      const percent = p ? Math.floor((p.loaded / p.total) * 100) : 0;
      el.progress.value = percent;
      el.statusText.textContent =
        `Loading the search index (${formatBytes(tier1Bytes)}): ${percent}%. ` +
        "On a slow connection the first search can take 15 seconds or more; " +
        (state.q.trim()
          ? "yours will run as soon as names have loaded."
          : "it runs as soon as names have loaded.");
    } else if (status.details === "ready") {
      el.statusText.textContent = `Searching names, ID numbers, addresses and remarks of ${formatCount(status.entityCount ?? config.manifest.entityCount)} entries.`;
    } else if (status.details === "error") {
      el.statusText.textContent =
        "Searching names only: ID numbers, addresses and remarks could not be loaded. Reload the page to try again.";
    } else {
      el.statusText.textContent = "Searching names; ID numbers, addresses & remarks loading…";
    }
  }

  let client: SearchClient;
  try {
    client = new SearchClient({
      manifestUrl: config.manifestUrl,
      manifest: config.manifest,
      onStatus: (status) => {
        if (status.names === "error" && !loadFailed) {
          loadFailed = true;
          showResults(null);
        }
        showStatus(status);
        // Timings for pnpm bench:page (tests/bench/search-page.ts).
        if (status.names === "ready" && !performance.getEntriesByName("sss:names-ready").length) {
          performance.mark("sss:names-ready");
        }
        if (
          status.details === "ready" &&
          !performance.getEntriesByName("sss:details-ready").length
        ) {
          performance.mark("sss:details-ready");
        }
        // Tier 2 arrived: search again, now including IDs, addresses and remarks.
        if (status.details === "ready" && response && !response.searched.details) search(false);
      },
    });
  } catch (error) {
    el.status.hidden = true;
    el.error.hidden = false;
    el.errorText.textContent = `Search cannot run in this browser (${error instanceof Error ? error.message : String(error)}).`;
    return;
  }
  showStatus(client.status);

  // ── Searching ───────────────────────────────────────────────────────────

  async function search(announceNow: boolean) {
    const seq = ++searchSeq;
    const query = state.q;
    if (!query.trim()) {
      response = null;
      showResults(null);
      announce("", true);
      return;
    }
    if (loadFailed) return;
    if (client.status.names !== "ready" && !pendingAnnounced) {
      pendingAnnounced = true;
      announce("The search index is still loading. Results will follow.", true);
      showStatus(client.status);
    }
    try {
      const res = await client.search(query, {
        minScore: state.min,
        limit: LIMIT,
        filter: {
          ...(state.kind ? { kind: state.kind as EntityKind } : {}),
          ...(state.program ? { program: state.program } : {}),
          ...(state.country ? { country: state.country } : {}),
        },
      });
      if (seq !== searchSeq) return;
      response = res;
      showResults(res);
      announce(summaryText(res), announceNow);
    } catch (error) {
      if (error instanceof SupersededError || seq !== searchSeq || loadFailed) return;
      response = null;
      showResults(null);
      el.error.hidden = false;
      el.errorText.textContent = `This search failed (${error instanceof Error ? error.message : String(error)}). Try again or reload the page.`;
    }
  }

  // ── Results ─────────────────────────────────────────────────────────────

  function filterSummary(): string {
    const parts: string[] = [];
    if (state.kind) parts.push(`type ${KIND_LABELS[state.kind as EntityKind] ?? state.kind}`);
    if (state.program) parts.push(`program ${state.program}`);
    if (state.country) parts.push(`country ${render.countryName(state.country)}`);
    return parts.join(", ");
  }

  function summaryText(res: SearchResponse): string {
    const count = res.total === 0 ? "No results" : plural(res.total, "result", "results");
    const filters = filterSummary();
    return `${count} for ${quoted(res.query)}${filters ? `, filtered by ${filters}` : ""}.`;
  }

  function showResults(res: SearchResponse | null) {
    if (!loadFailed) el.error.hidden = true;
    // A new response (e.g. tier 2 arriving) must not pull focus out from under
    // someone moving through the results: keep it on the same entry if it is still listed.
    const focused =
      document.activeElement instanceof HTMLAnchorElement &&
      el.list.contains(document.activeElement)
        ? document.activeElement.getAttribute("href")
        : null;
    el.list.replaceChildren();
    shown = 0;
    if (!res) {
      el.results.hidden = true;
      el.intro.hidden = !!state.q.trim();
      return;
    }
    el.intro.hidden = true;
    el.results.hidden = false;
    el.heading.textContent =
      res.total === 0
        ? `No results for ${quoted(res.query)}`
        : `${plural(res.total, "result", "results")} for ${quoted(res.query)}`;

    const notes: string[] = [];
    const filters = filterSummary();
    if (filters || state.min !== DEFAULT_MIN) {
      notes.push(
        `Showing scores of ${state.min} or more${filters ? `, filtered by ${filters}` : ""}.` +
          (filters && res.unfilteredTotal > res.total
            ? ` ${plural(res.unfilteredTotal, "result matches", "results match")} without the filters.`
            : ""),
      );
    }
    if (res.capped) {
      notes.push(
        "Many entries are close to this search, so this is showing the best matches; refine your search to find others.",
      );
    }
    if (!res.searched.details) {
      notes.push(
        "Names only so far: ID numbers, addresses and remarks are still loading, and the results will update when they arrive.",
      );
    }
    if (res.missingTranslit.length) {
      notes.push(
        "The table for converting this script to Latin letters could not be loaded, so names the list has only in Latin letters were not searched.",
      );
    }
    el.note.textContent = notes.join(" ");
    el.note.hidden = notes.length === 0;

    el.actions.hidden = res.total === 0;
    el.printSummary.textContent = [
      `Search: ${quoted(res.query)}`,
      `minimum score ${state.min}`,
      filters,
      ...config.manifest.datasets.map((d) => `${d.title}, data as of ${d.dataAsOf}`),
      `printed ${new Date().toISOString().slice(0, 10)}`,
    ]
      .filter(Boolean)
      .join(" · ");

    el.empty.hidden = res.total > 0;
    el.list.hidden = res.total === 0;
    if (res.total === 0) {
      el.emptyText.textContent =
        filters && res.unfilteredTotal > 0
          ? `Nothing matched with these filters, but ${plural(res.unfilteredTotal, "result matches", "results match")} without them.`
          : `Nothing scored ${state.min} or more.`;
      el.emptyClear.hidden = !(filters && res.unfilteredTotal > 0);
      el.emptyLower.hidden = state.min <= LOWER_MIN;
      el.emptyLower.textContent = `Show weaker matches (minimum score ${LOWER_MIN})`;
    }
    showMore(false);
    if (focused) {
      const same = [...el.list.querySelectorAll<HTMLAnchorElement>(".result-link")].find(
        (a) => a.getAttribute("href") === focused,
      );
      (same ?? el.input).focus();
    }
    if (res.results.length && !firstResultMarked) {
      firstResultMarked = true;
      performance.mark("sss:first-result");
    }
  }

  function showMore(focusNew: boolean) {
    if (!response) return;
    const start = shown;
    const end = Math.min(response.results.length, shown + PAGE_SIZE);
    const items = response.results
      .slice(start, end)
      .map((r, i) => renderResult(r, start + i, render));
    el.list.append(...items);
    shown = end;
    const left = response.results.length - shown;
    el.more.hidden = left <= 0;
    el.more.textContent = `Show more results (${formatCount(left)} more)`;
    if (focusNew) items[0]?.querySelector<HTMLAnchorElement>(".result-link")?.focus();
  }
  el.more.addEventListener("click", () => showMore(true));

  // ── Live region ─────────────────────────────────────────────────────────

  function announce(text: string, now: boolean) {
    clearTimeout(announceTimer);
    const say = () => {
      // Clear first, so the same words are announced again for a new search.
      el.live.textContent = "";
      if (text)
        requestAnimationFrame(() => {
          el.live.textContent = text;
        });
    };
    if (now) say();
    else announceTimer = setTimeout(say, ANNOUNCE_DELAY_MS);
  }

  // ── Keyboard ────────────────────────────────────────────────────────────

  const links = () => [...el.list.querySelectorAll<HTMLAnchorElement>(".result-link")];
  const isEditable = (node: EventTarget | null) =>
    node instanceof HTMLElement &&
    (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName));

  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditable(event.target)) return;
    event.preventDefault();
    el.input.focus();
    el.input.select();
  });
  el.input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && el.input.value) {
      // Some browsers clear a search box on Esc and some do not: always clear it.
      event.preventDefault();
      el.input.value = "";
      el.input.dispatchEvent(new Event("input"));
      return;
    }
    if (event.key !== "ArrowDown") return;
    const first = links()[0];
    if (!first) return;
    event.preventDefault();
    first.focus();
  });
  el.list.addEventListener("keydown", (event) => {
    const all = links();
    const at = all.indexOf(event.target as HTMLAnchorElement);
    if (at === -1) return;
    let next: HTMLElement | undefined;
    if (event.key === "ArrowDown") next = all[at + 1] ?? (el.more.hidden ? undefined : el.more);
    else if (event.key === "ArrowUp") next = at === 0 ? el.input : all[at - 1];
    else if (event.key === "Home") next = all[0];
    else if (event.key === "End") next = all.at(-1);
    else return;
    event.preventDefault();
    next?.focus();
  });

  // ── CSV and print ───────────────────────────────────────────────────────

  el.exportCsv.addEventListener("click", () => {
    if (!response?.results.length) return;
    const csv = resultsCsv(response.results, csvContext);
    const dataAsOf = config.manifest.datasets[0]?.dataAsOf ?? "";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = csvFileName(response.query, dataAsOf);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  el.print.addEventListener("click", () => print());
  // Print every result, not just the ones shown so far.
  addEventListener("beforeprint", () => {
    while (response && shown < response.results.length) showMore(false);
  });

  // ── Go ──────────────────────────────────────────────────────────────────

  if (state.q.trim()) {
    el.intro.hidden = true;
    search(true);
  }
}
