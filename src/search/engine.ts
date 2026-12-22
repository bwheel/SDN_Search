// The search engine (PLAN.md §6). Pure computation over loaded index files:
// src/search/worker.ts runs it in a Web Worker in the browser, and the golden
// tests run it in Node, so both exercise exactly the same code.
//
// A search: normalize the query → MiniSearch candidates (prefix + fuzzy) →
// rescore each candidate name 0–100 → best match per entity → (tier 2) exact
// identifier lookup and address/remarks matches → sort, cut at minScore.

import MiniSearch, { type Query } from "minisearch";
import {
  hasNonLatin,
  normalizeIdentifier,
  normalizeText,
  type ToAscii,
  type TranslitGroup,
  transliterate,
  translitGroupOf,
  translitTable,
} from "../lib/normalize.ts";
import type { EntityKind, NameType } from "../lib/schema.ts";
import {
  DEFAULT_MIN_SCORE,
  FIELD_MAX,
  highlightRanges,
  idfWeights,
  informativeness,
  type MatchField,
  nameSimilarity,
  type Prepared,
  prepare,
  type ScoreLabel,
  scoreLabel,
  textSimilarity,
  toScore,
  WordCache,
  type WordWeight,
} from "../lib/score.ts";
import {
  type IdsFile,
  INDEX_FORMAT,
  type IndexDoc,
  MINISEARCH_OPTIONS,
  type PlacesFile,
  type SummaryFile,
} from "./format.ts";

export interface SearchOptions {
  /** Results below this score are left out. Default DEFAULT_MIN_SCORE. */
  minScore?: number;
  /** At most this many results. Default 100. */
  limit?: number;
  /** Only entities that pass every filter given (§7.1: kind, program, country). */
  filter?: SearchFilter;
}

/** Result filters. They narrow the results and never change a score. */
export interface SearchFilter {
  kind?: EntityKind;
  /** A program code as the source writes it, e.g. "SDGT". */
  program?: string;
  /** An ISO 3166 code (or XK, AN), as in Entity.countries. */
  country?: string;
}

export interface EntitySummary {
  id: string;
  dataset: string;
  sourceId: string;
  name: string;
  kind: EntityKind;
  programs: string[];
  countries: string[];
  listedOn?: string;
}

/** What matched, for the match explanation (§6). */
export interface Match {
  field: MatchField;
  /** The matching name, identifier number, address or remarks, as the source writes it. */
  text: string;
  /** Ranges [start, end) of `text` to highlight. */
  ranges: [number, number][];
  /** Name matches: the alias type and the weak-alias flag. */
  nameType?: NameType;
  weak?: boolean;
  /** True if the match went through a transliteration (e.g. Путин ↔ Putin). */
  transliterated?: boolean;
  /** Identifier matches: the document type, e.g. "Passport". */
  idType?: string;
}

export interface SearchResult {
  entity: EntitySummary;
  score: number;
  label: ScoreLabel;
  match: Match;
}

export interface SearchResponse {
  query: string;
  /** The query as compared (normalizeText). */
  normalized: string;
  /** Results at or above minScore, best first, at most `limit`. */
  results: SearchResult[];
  /** How many entities reached minScore and passed the filters (may exceed results.length). */
  total: number;
  /** How many reached minScore before the filters; equals `total` without filters. */
  unfilteredTotal: number;
  /**
   * True if a field had more candidates than were rescored: `total` is then
   * a lower bound, and a more specific query may find more.
   */
  capped: boolean;
  /** Which fields were searched: names (tier 1) and, once loaded, the rest (tier 2). */
  searched: { names: boolean; details: boolean };
  /** Translit groups the query needed but that were not loaded. */
  missingTranslit: string[];
  ms: number;
}

/**
 * MiniSearch candidates rescored per field and query, in BM25 order; the rest
 * are dropped (SearchResponse.capped). 300 loses nothing in the golden set
 * and keeps the slowest queries near 20 ms on a desktop.
 */
const MAX_CANDIDATES = 300;

const fuzzy = (term: string) => (term.length >= 6 ? 2 : term.length >= 4 ? 1 : false);
const prefix = (term: string) => term.length >= 2;
/** Transliterations are machine readings: one edit for long words, no more. */
const translitFuzzy = (term: string) => (term.length >= 6 ? 1 : false);

/**
 * The MiniSearch query for candidate retrieval. Every word may be up to one
 * edit off (4–5 letters) or two (6 and more: two let a swap of adjacent
 * letters through, "rosnfet"). Only the last word, which may still be being
 * typed, also matches as a prefix. Transliterated words (the ASCII reading of
 * a native-script query) match only whole words, or with one edit when long:
 * as prefixes, syllables such as "li" or "si" would match half the index.
 */
export function retrievalQuery(query: Prepared, translit: Prepared | null): Query {
  const queries: Query[] = [];
  const head = query.tokens.slice(0, -1);
  const last = query.tokens.at(-1);
  if (head.length) queries.push({ queries: [head.join(" ")], fuzzy, prefix: false });
  if (last) queries.push({ queries: [last], fuzzy, prefix });
  const extra = translit?.tokens.filter((t) => !query.tokens.includes(t)) ?? [];
  if (extra.length)
    queries.push({ queries: [extra.join(" ")], fuzzy: translitFuzzy, prefix: false });
  return { combineWith: "OR", queries };
}

/**
 * Similarity is scaled between this and 1 by how informative the query is
 * (see informativeness()); an exact match of the whole name is not scaled.
 */
const INFORMATIVE_FLOOR = 0.6;

interface Candidate {
  entity: number;
  score: number;
  field: MatchField;
  match: Omit<Match, "ranges">;
  /** Query tokens to highlight with. */
  tokens: readonly string[];
}

/** Field order for ties: name > identifier > address > remarks. */
const FIELD_RANK: Record<MatchField, number> = { name: 0, identifier: 1, address: 2, remarks: 3 };

function better(a: Candidate, b: Candidate | undefined): boolean {
  if (!b) return true;
  if (a.score !== b.score) return a.score > b.score;
  return FIELD_RANK[a.field] < FIELD_RANK[b.field];
}

export class SearchEngine {
  private summary: SummaryFile | null = null;
  private names: MiniSearch<IndexDoc> | null = null;
  private nameWeight: WordWeight = () => 1;
  private nameReference = 1;
  private ids: IdsFile | null = null;
  private places: PlacesFile | null = null;
  private placesIndex: MiniSearch<IndexDoc> | null = null;
  private placeWeight: WordWeight = () => 1;
  private placeReference = 1;
  private translitGroups = new Map<string, TranslitGroup>();
  private toAscii: ToAscii = translitTable([]);
  private prepared = new Map<string, Prepared>();
  private entityCache: (EntitySummary | undefined)[] = [];

  get tier1Ready(): boolean {
    return this.summary !== null && this.names !== null;
  }

  get tier2Ready(): boolean {
    return this.ids !== null && this.placesIndex !== null;
  }

  /** Tier 1: the summary store and the names index (JSON text or a parsed object). */
  loadTier1(summary: SummaryFile, namesIndex: string | object): void {
    checkFormat(summary.format, "summary");
    this.summary = summary;
    this.names =
      typeof namesIndex === "string"
        ? MiniSearch.loadJSON<IndexDoc>(namesIndex, MINISEARCH_OPTIONS)
        : MiniSearch.loadJS<IndexDoc>(namesIndex as never, MINISEARCH_OPTIONS);
    this.nameWeight = idfWeights(summary.common, summary.names.length);
    this.nameReference = Math.log(1 + summary.names.length / 20);
    this.entityCache = new Array(summary.entities.length);
  }

  /** Tier 2: identifiers, addresses and remarks. */
  loadTier2(ids: IdsFile, places: PlacesFile): void {
    checkFormat(ids.format, "ids");
    checkFormat(places.format, "places");
    this.ids = ids;
    this.places = places;
    this.placesIndex = MiniSearch.loadJS<IndexDoc>(places.index as never, MINISEARCH_OPTIONS);
    this.placeWeight = idfWeights(places.common, places.rows.length);
    this.placeReference = Math.log(1 + places.rows.length / 20);
  }

  /** The transliteration groups a query needs that are not loaded yet. */
  missingTranslit(query: string): string[] {
    const normalized = normalizeText(query);
    if (!hasNonLatin(normalized)) return [];
    const missing = new Set<string>();
    for (const c of normalized) {
      if (c.charCodeAt(0) < 0x80) continue;
      const group = translitGroupOf(c);
      if (group && !this.translitGroups.has(group)) missing.add(group);
    }
    return [...missing];
  }

  addTranslit(name: string, group: TranslitGroup): void {
    this.translitGroups.set(name, group);
    this.toAscii = translitTable([...this.translitGroups.values()]);
  }

  /** Summary of entity `index`, for results (cached). */
  entity(index: number): EntitySummary {
    const cached = this.entityCache[index];
    if (cached) return cached;
    const s = this.requireSummary();
    const row = s.entities[index];
    if (!row) throw new RangeError(`no entity ${index}`);
    const [ds, sourceId, name, kind, programs, countries, listedOn] = row;
    const dataset = s.datasets[ds]?.id ?? "";
    const summary: EntitySummary = {
      id: `${dataset}:${sourceId}`,
      dataset,
      sourceId,
      name,
      kind: s.kinds[kind] as EntityKind,
      programs: programs.map((p) => s.programs[p] ?? ""),
      countries: countries ? countries.split(" ") : [],
      ...(listedOn ? { listedOn } : {}),
    };
    this.entityCache[index] = summary;
    return summary;
  }

  search(query: string, options: SearchOptions = {}): SearchResponse {
    const started = now();
    const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
    const limit = options.limit ?? 100;
    const normalized = normalizeText(query);
    const response: SearchResponse = {
      query,
      normalized,
      results: [],
      total: 0,
      unfilteredTotal: 0,
      capped: false,
      searched: { names: this.tier1Ready, details: this.tier2Ready },
      missingTranslit: [],
      ms: 0,
    };
    if (!this.tier1Ready) throw new Error("search index not loaded");

    const best = new Map<number, Candidate>();
    const offer = (c: Candidate) => {
      if (better(c, best.get(c.entity))) best.set(c.entity, c);
    };

    if (normalized) {
      response.missingTranslit = this.missingTranslit(query);
      const translit = hasNonLatin(normalized) ? transliterate(normalized, this.toAscii) : "";
      response.capped = this.searchNames(normalized, translit, offer);
      if (this.tier2Ready) {
        response.capped = this.searchPlaces(normalized, translit, offer) || response.capped;
      }
    }
    if (this.tier2Ready) this.searchIds(query, offer);

    const reached = [...best.values()].filter((c) => c.score >= minScore);
    response.unfilteredTotal = reached.length;
    const passes = this.filterTest(options.filter);
    const ranked = reached
      .filter((c) => passes(c.entity))
      .sort(
        (a, b) =>
          b.score - a.score ||
          FIELD_RANK[a.field] - FIELD_RANK[b.field] ||
          this.entityName(a.entity).localeCompare(this.entityName(b.entity)),
      );
    response.total = ranked.length;
    response.results = ranked.slice(0, limit).map((c) => ({
      entity: this.entity(c.entity),
      score: c.score,
      label: scoreLabel(c.score),
      match: {
        ...c.match,
        ranges:
          c.field === "identifier"
            ? [[0, c.match.text.length]]
            : highlightRanges(c.match.text, c.tokens, normalizeText),
      },
    }));
    response.ms = now() - started;
    return response;
  }

  // ── Fields ──────────────────────────────────────────────────────────────

  /** Returns true if candidates were capped. */
  private searchNames(normalized: string, translit: string, offer: (c: Candidate) => void) {
    const s = this.requireSummary();
    const names = this.names as MiniSearch<IndexDoc>;
    // Only a query typed in Latin letters gets prefix credit for its last
    // word: a transliteration is complete, and consonant-only readings of
    // Arabic would otherwise prefix-match far too much ("bshr" → "bshry").
    const query = prepare(normalized, true);
    const queryTranslit = translit ? prepare(translit) : null;
    const hits = names.search(retrievalQuery(query, queryTranslit));
    const weight = this.nameWeight;
    const cache = new WordCache();
    const scale = (tokens: readonly string[]) =>
      INFORMATIVE_FLOOR +
      (1 - INFORMATIVE_FLOOR) * informativeness(tokens, weight, this.nameReference);
    const queryScale = scale(query.tokens);
    const translitScale = queryTranslit ? scale(queryTranslit.tokens) : 1;

    for (let i = 0; i < hits.length && i < MAX_CANDIDATES; i++) {
      const doc = hits[i]?.id as number;
      const row = s.names[doc];
      if (!row) continue;
      const [entity, type, weak, display, nameTranslit] = row;
      const name = this.prep(display);
      const alt = nameTranslit ? prepare(nameTranslit) : null;

      // Direct match, then the transliterated pairings.
      const exact = (q: Prepared, n: Prepared) => (q.text === n.text ? 1 : 0);
      let sim = nameSimilarity(query, name, weight, cache);
      let scaleBy = exact(query, name) ? 1 : queryScale;
      let transliterated = false;
      let tokens = query.tokens;
      const tryPair = (q: Prepared | null, n: Prepared | null, qs: number) => {
        if (!q || !n) return;
        const s2 = nameSimilarity(q, n, weight, cache);
        const sc = exact(q, n) ? 1 : qs;
        if (s2 * sc > sim * scaleBy) {
          sim = s2;
          scaleBy = sc;
          transliterated = true;
          tokens = q.tokens;
        }
      };
      tryPair(query, alt, queryScale);
      tryPair(queryTranslit, name, translitScale);
      tryPair(queryTranslit, alt, translitScale);

      const score = toScore(sim * scaleBy, "name", { weak: weak === 1, transliterated });
      offer({
        entity,
        score,
        field: "name",
        tokens,
        match: {
          field: "name",
          text: display,
          nameType: s.nameTypes[type] as NameType,
          weak: weak === 1,
          ...(transliterated ? { transliterated } : {}),
        },
      });
    }
    return hits.length > MAX_CANDIDATES;
  }

  /** Returns true if candidates were capped. */
  private searchPlaces(normalized: string, translit: string, offer: (c: Candidate) => void) {
    const places = this.places as PlacesFile;
    const index = this.placesIndex as MiniSearch<IndexDoc>;
    const query = prepare(normalized, true);
    const queryAlt = translit ? prepare(translit) : null;
    const hits = index.search(retrievalQuery(query, queryAlt));
    const weight = this.placeWeight;
    const cache = new WordCache();
    const scale =
      INFORMATIVE_FLOOR +
      (1 - INFORMATIVE_FLOOR) * informativeness(query.tokens, weight, this.placeReference);

    for (let i = 0; i < hits.length && i < MAX_CANDIDATES; i++) {
      const row = places.rows[hits[i]?.id as number];
      if (!row) continue;
      const [entity, fieldIndex, text] = row;
      const field: MatchField = fieldIndex === 0 ? "address" : "remarks";
      const prepared = this.prep(text);
      let sim = textSimilarity(query, prepared, weight, cache);
      let tokens = query.tokens;
      if (queryAlt) {
        const alt = textSimilarity(queryAlt, prepared, weight, cache);
        if (alt > sim) {
          sim = alt;
          tokens = queryAlt.tokens;
        }
      }
      offer({
        entity,
        score: toScore(sim * scale, field),
        field,
        tokens,
        match: { field, text },
      });
    }
    return hits.length > MAX_CANDIDATES;
  }

  private searchIds(query: string, offer: (c: Candidate) => void) {
    const ids = this.ids as IdsFile;
    for (const key of identifierKeys(query)) {
      for (const [entity, type, number] of ids.ids[key] ?? []) {
        offer({
          entity,
          score: FIELD_MAX.identifier,
          field: "identifier",
          tokens: [],
          match: { field: "identifier", text: number, idType: ids.types[type] ?? "" },
        });
      }
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** A test for entity indexes against a filter, on the raw summary rows. */
  private filterTest(filter: SearchFilter | undefined): (entity: number) => boolean {
    const s = this.requireSummary();
    const { kind, program, country } = filter ?? {};
    if (!kind && !program && !country) return () => true;
    const kindIndex = kind ? s.kinds.indexOf(kind) : -1;
    const programIndex = program ? s.programs.indexOf(program) : -1;
    return (entity) => {
      const row = s.entities[entity];
      if (!row) return false;
      const [, , , k, programs, countries] = row;
      if (kind && k !== kindIndex) return false;
      if (program && !programs.includes(programIndex)) return false;
      if (country && !` ${countries} `.includes(` ${country} `)) return false;
      return true;
    };
  }

  private prep(display: string): Prepared {
    let p = this.prepared.get(display);
    if (!p) {
      p = prepare(normalizeText(display));
      this.prepared.set(display, p);
    }
    return p;
  }

  private entityName(index: number): string {
    return this.summary?.entities[index]?.[2] ?? "";
  }

  private requireSummary(): SummaryFile {
    if (!this.summary) throw new Error("search index not loaded");
    return this.summary;
  }
}

/** The shortest identifier the exact lookup accepts, so "al" never hits an ID "AL". */
export const MIN_ID_LENGTH = 4;

/**
 * Lookup keys for a query: the whole query as one identifier, and each word
 * that has a digit in it ("passport A1234567" finds A1234567).
 */
export function identifierKeys(query: string): string[] {
  const keys = new Set<string>();
  const whole = normalizeIdentifier(query);
  if (whole.length >= MIN_ID_LENGTH) keys.add(whole);
  for (const word of query.split(/\s+/)) {
    const key = normalizeIdentifier(word);
    if (key.length >= MIN_ID_LENGTH && /\p{N}/u.test(key)) keys.add(key);
  }
  return [...keys];
}

function checkFormat(format: number, file: string) {
  if (format !== INDEX_FORMAT) {
    throw new Error(`${file}: index format ${format}, expected ${INDEX_FORMAT}`);
  }
}

const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());
