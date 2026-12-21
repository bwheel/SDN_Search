// The search state in the page address (PLAN.md §7.1, decision of
// 2026-12-21): a URL fragment, `#q=…&kind=…&program=…&country=…&min=…`.
// Browsers never send the fragment to the server, so a search stays on the
// device even when its link is reloaded, bookmarked or shared.
//
// Pure functions only, shared by the search page and the 404 page's form.

/** The default minimum score (§6, §15.4). Kept here, not imported from the scorer, to keep this module tiny. */
export const DEFAULT_MIN = 80;

/** How long a query may be; longer ones are cut. */
export const MAX_QUERY_LENGTH = 200;

export interface SearchState {
  q: string;
  /** "" = any. */
  kind: string;
  program: string;
  country: string;
  /** Minimum score, 0–100. */
  min: number;
}

export const EMPTY_STATE: Readonly<SearchState> = Object.freeze({
  q: "",
  kind: "",
  program: "",
  country: "",
  min: DEFAULT_MIN,
});

const KEYS = ["q", "kind", "program", "country", "min"] as const;

/** A minimum score from text: a whole number 0–100, else the default. */
export function parseMin(text: string | null | undefined): number {
  if (text == null || !/^\s*\d{1,3}\s*$/.test(text)) return DEFAULT_MIN;
  const n = Number(text);
  return n >= 0 && n <= 100 ? n : DEFAULT_MIN;
}

function fromParams(params: URLSearchParams): SearchState {
  return {
    q: (params.get("q") ?? "").slice(0, MAX_QUERY_LENGTH),
    kind: params.get("kind") ?? "",
    program: params.get("program") ?? "",
    country: params.get("country") ?? "",
    min: parseMin(params.get("min")),
  };
}

const hasStateKey = (params: URLSearchParams) => KEYS.some((k) => params.has(k));

/**
 * The state a fragment holds ("#q=…" or "q=…"). An empty fragment is the
 * empty search. A fragment that holds no search key (an in-page link such
 * as the skip link's "#main") returns null: it is not a search and must not
 * clear one.
 */
export function parseFragment(hash: string): SearchState | null {
  const text = hash.replace(/^#/, "");
  if (!text) return { ...EMPTY_STATE };
  const params = new URLSearchParams(text);
  return hasStateKey(params) ? fromParams(params) : null;
}

/** The fragment for a state, without "#": defaults and empty values are left out. "" for the empty search. */
export function toFragment(state: SearchState): string {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.kind) params.set("kind", state.kind);
  if (state.program) params.set("program", state.program);
  if (state.country) params.set("country", state.country);
  if (state.min !== DEFAULT_MIN) params.set("min", String(state.min));
  return params.toString();
}

export const sameState = (a: SearchState, b: SearchState): boolean =>
  KEYS.every((k) => a[k] === b[k]);

/** True if any filter differs from its default. */
export const hasFilters = (s: SearchState): boolean =>
  !!(s.kind || s.program || s.country || s.min !== DEFAULT_MIN);

/**
 * An old-style address (`/?q=putin&kind=person`, as §7.1 first had it) moved
 * into the fragment: the search keys leave the query string and become the
 * fragment, unless the fragment already holds a search, which wins. Returns
 * the new path + query + fragment, or null if the address has no search keys
 * in its query string.
 */
export function migrateLegacyQuery(location: {
  pathname: string;
  search: string;
  hash: string;
}): string | null {
  const params = new URLSearchParams(location.search);
  if (!hasStateKey(params)) return null;
  const legacy = fromParams(params);
  for (const k of KEYS) params.delete(k);
  const rest = params.toString();
  const current = parseFragment(location.hash);
  const fragment =
    current && location.hash.replace(/^#/, "")
      ? location.hash.replace(/^#/, "")
      : toFragment(legacy);
  return `${location.pathname}${rest ? `?${rest}` : ""}${fragment ? `#${fragment}` : ""}`;
}
