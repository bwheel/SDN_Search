// Scoring, shared by the browser and the golden tests.
//
// Every comparison takes text already in normalizeText() form. A name match
// is a blend of Jaro-Winkler on the whole string and a fuzzy token-set ratio,
// so word order does not matter; token weights come from how common each word
// is, so "vladimir" counts for less than "putin". Scores run 0–100.

/** Jaro-Winkler similarity, 0–1. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatched = new Uint8Array(a.length);
  const bMatched = new Uint8Array(b.length);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const end = Math.min(b.length, i + range + 1);
    for (let j = Math.max(0, i - range); j < end; j++) {
      if (!bMatched[j] && a[i] === b[j]) {
        aMatched[i] = bMatched[j] = 1;
        matches++;
        break;
      }
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  for (let i = 0, k = 0; i < a.length; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Optimal string alignment distance (Levenshtein plus adjacent swaps). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const n = b.length + 1;
  // Three rolling rows in one buffer: i-2, i-1, i.
  const rows = new Uint16Array(3 * n);
  for (let j = 0; j < n; j++) rows[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = (i % 3) * n;
    const prev = ((i - 1) % 3) * n;
    const prev2 = ((i + 1) % 3) * n;
    rows[cur] = i;
    for (let j = 1; j < n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let d = Math.min(
        (rows[prev + j] as number) + 1,
        (rows[cur + j - 1] as number) + 1,
        (rows[prev + j - 1] as number) + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        d = Math.min(d, (rows[prev2 + j - 2] as number) + 1);
      }
      rows[cur + j] = d;
    }
  }
  return rows[(a.length % 3) * n + b.length] as number;
}

const letterCounts = new Int16Array(128);

/**
 * A cheap upper bound on the Jaro-Winkler / edit-distance mean, from the
 * letters two words share: Jaro can match at most that many, and the edit
 * distance is at least the longer length minus it. Most word pairs in a
 * search are unrelated, and this rules them out without the full comparison.
 * Words with non-ASCII letters get 1 (no bound).
 */
export function similarityBound(a: string, b: string): number {
  let common = 0;
  for (let i = 0; i < a.length; i++) {
    const c = a.charCodeAt(i);
    if (c >= 128) {
      letterCounts.fill(0);
      return 1;
    }
    letterCounts[c] = (letterCounts[c] as number) + 1;
  }
  let ascii = true;
  for (let i = 0; i < b.length; i++) {
    const c = b.charCodeAt(i);
    if (c >= 128) {
      ascii = false;
      break;
    }
    if ((letterCounts[c] as number) > 0) {
      letterCounts[c] = (letterCounts[c] as number) - 1;
      common++;
    }
  }
  letterCounts.fill(0);
  if (!ascii) return 1;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && a[prefix] === b[prefix]) prefix++;
  const jaro = (common / a.length + common / b.length + 1) / 3;
  const jw = jaro + prefix * 0.1 * (1 - jaro);
  return (jw + common / Math.max(a.length, b.length)) / 2;
}

/** The shortest query word that may match the start of a longer word. */
const MIN_PREFIX = 3;

/**
 * How alike two words are, 0–1: the mean of Jaro-Winkler and an edit-distance
 * ratio, so one typo in a long word costs little and a different short word
 * costs a lot ("putin" / "puttin" 0.9, "putin" / "pushkin" 0.7). Words with
 * the same consonant skeleton count as near matches (see skeleton()).
 *
 * With `prefix`, a query word that starts a longer word ("vlad" → "vladimir")
 * also counts as a near match: for the last word of a query, which may still
 * be being typed.
 */
export function wordSimilarity(query: string, word: string, prefix = false): number {
  if (query === word) return 1;
  let sim = 0;
  if (similarityBound(query, word) >= WORD_FLOOR) {
    const ratio = 1 - editDistance(query, word) / Math.max(query.length, word.length);
    sim = (jaroWinkler(query, word) + ratio) / 2;
  }
  if (prefix && query.length >= MIN_PREFIX && word.startsWith(query)) {
    sim = Math.max(sim, 0.85 + 0.1 * (query.length / word.length));
  }
  if (sim < SKELETON_SIMILARITY) {
    const key = cachedSkeleton(query);
    if (key && key === cachedSkeleton(word)) sim = SKELETON_SIMILARITY;
  }
  return sim < WORD_FLOOR ? 0 : sim;
}

/** Similarity of two words that differ only in vowels and look-alike consonants. */
const SKELETON_SIMILARITY = 0.92;

/** Consonant spellings that transliterations use interchangeably. */
const SKELETON_MAP: [RegExp, string][] = [
  [/ph/g, "f"],
  [/([tdk])h/g, "$1"],
  [/gh/g, "g"],
  [/ck|q|c(?=[aou]|$)/g, "k"],
  [/w/g, "v"],
  [/x/g, "ks"],
  [/(.)\1+/g, "$1"],
  [/[aeiouy]+/g, "*"],
];

/** Below this a word pair is treated as unrelated. */
const WORD_FLOOR = 0.6;

/** A skeleton needs this many consonants to say anything. */
const MIN_SKELETON_CONSONANTS = 3;

/**
 * The consonant skeleton of a Latin word, for transliteration variants:
 * doubled letters and look-alike consonants merged, each run of vowels
 * reduced to a placeholder. "hizballah" and "hezbolah" → "h*zb*l*h";
 * "mohammed" and "muhammad" → "m*h*m*d"; but "bashar" (b*sh*r) and "bushra"
 * (b*shr*) stay apart. "" when the word is not plain Latin or has fewer than
 * MIN_SKELETON_CONSONANTS consonants.
 */
export function skeleton(word: string): string {
  if (!/^[a-z]+$/.test(word)) return "";
  let key = word;
  for (const [re, to] of SKELETON_MAP) key = key.replace(re, to);
  return key.replaceAll("*", "").length >= MIN_SKELETON_CONSONANTS ? key : "";
}

const skeletons = new Map<string, string>();

/** skeleton(), memoized: every candidate name repeats the same words. */
function cachedSkeleton(word: string): string {
  let key = skeletons.get(word);
  if (key === undefined) {
    if (skeletons.size > 100_000) skeletons.clear();
    key = skeleton(word);
    skeletons.set(word, key);
  }
  return key;
}

/** Text prepared once for comparison. */
export interface Prepared {
  text: string;
  tokens: string[];
  /** The text without spaces, for "alqaida" ≈ "al qaida". */
  compact: string;
  /** A query whose last word may be incomplete (see wordSimilarity's `prefix`). */
  partial: boolean;
}

export function prepare(normalized: string, partial = false): Prepared {
  return {
    text: normalized,
    tokens: normalized ? normalized.split(" ") : [],
    compact: normalized.replaceAll(" ", ""),
    partial,
  };
}

/** How much a word counts: rare words more than common ones. */
export type WordWeight = (word: string) => number;

/**
 * Weights from document frequencies: `common` holds the frequency of every
 * word in at least a few names; a word missing from it is rare. `total` is
 * the number of names. A smoothed inverse document frequency.
 */
export function idfWeights(common: Readonly<Record<string, number>>, total: number): WordWeight {
  const max = Math.log(1 + total);
  return (word) => {
    const df = common[word];
    return df === undefined ? max : Math.log(1 + total / df);
  };
}

export const uniformWeights: WordWeight = () => 1;

/**
 * Word similarities memoized for the length of one search: candidate names
 * share most of their words, so most pairs repeat. Two levels (query word,
 * then word) so lookups hash strings that already exist, instead of building
 * a key per lookup.
 */
export class WordCache {
  private plain = new Map<string, Map<string, number>>();
  private prefixed = new Map<string, Map<string, number>>();
  get(query: string, word: string, prefix = false): number {
    const rows = prefix ? this.prefixed : this.plain;
    let row = rows.get(query);
    if (!row) {
      row = new Map();
      rows.set(query, row);
    }
    let sim = row.get(word);
    if (sim === undefined) {
      sim = wordSimilarity(query, word, prefix);
      row.set(word, sim);
    }
    return sim;
  }
}

const similarity = (cache: WordCache | undefined, a: string, b: string, prefix = false) =>
  cache ? cache.get(a, b, prefix) : wordSimilarity(a, b, prefix);

/**
 * Order-free token-set score, 0–1: `querySide` times the weighted share of
 * the query's words that have a counterpart in the text, plus the rest times
 * the same share the other way round. Both come from one similarity matrix.
 * With `prefixLast`, the query's last word may match the start of a word.
 */
function tokenSet(
  query: readonly string[],
  text: readonly string[],
  weight: WordWeight,
  querySide: number,
  cache: WordCache | undefined,
  prefixLast: boolean,
): number {
  const queryBest = new Float64Array(query.length);
  const textBest = new Float64Array(text.length);
  for (let i = 0; i < query.length; i++) {
    const q = query[i] as string;
    const prefix = prefixLast && i === query.length - 1;
    for (let j = 0; j < text.length; j++) {
      const s = similarity(cache, q, text[j] as string, prefix);
      if (s > (queryBest[i] as number)) queryBest[i] = s;
      if (s > (textBest[j] as number)) textBest[j] = s;
    }
  }
  return (
    querySide * weightedShare(query, queryBest, weight) +
    (1 - querySide) * weightedShare(text, textBest, weight)
  );
}

function weightedShare(words: readonly string[], best: Float64Array, weight: WordWeight): number {
  let sum = 0;
  let total = 0;
  for (let i = 0; i < words.length; i++) {
    const w = weight(words[i] as string);
    // Raised to SHARPNESS, so a half-right word counts for much less than
    // half: "vladimir pushkin" must not look like "vladimir putin".
    sum += w * (best[i] as number) ** SHARPNESS;
    total += w;
  }
  return total === 0 ? 0 : sum / total;
}

/** How much the query's coverage of the name counts, against the reverse. */
const QUERY_SIDE = 0.8;

/** Exponent on word similarities in tokenSet(): 0.9 → 0.85, 0.7 → 0.59. */
const SHARPNESS = 1.5;

/** How far whole-string Jaro-Winkler may lift the token-set score (see nameSimilarity). */
const JW_LIFT = 0.1;

/**
 * Similarity of a query to a name, 0–1. Order-free token-set coverage in both
 * directions (a query that is all in the name scores well even if the name
 * has more words), blended with Jaro-Winkler on the whole string; and a
 * comparison without spaces for names written joined or split.
 */
export function nameSimilarity(
  query: Prepared,
  name: Prepared,
  weight: WordWeight,
  cache?: WordCache,
): number {
  if (!query.text || !name.text) return 0;
  if (query.text === name.text) return 1;
  const words = tokenSet(query.tokens, name.tokens, weight, QUERY_SIDE, cache, query.partial);
  // Whole-string Jaro-Winkler can lift the token score, by a fraction of the
  // difference: it rewards same-order near-copies but ignores which words
  // differ, so on its own "gugnin vladimir vladimirovich" would pass for
  // "putin vladimir vladimirovich".
  const jw = jaroWinkler(query.text, name.text);
  const blended = words + JW_LIFT * Math.max(0, jw - words);
  // Without spaces, for names written joined or split ("alqaida" / "al
  // qaida"): only when the word counts differ, otherwise the token score
  // already compared the same words.
  let joined = 0;
  if (query.compact === name.compact) joined = 0.99;
  else if (query.tokens.length !== name.tokens.length) {
    const sim = similarity(cache, query.compact, name.compact);
    joined = sim * sim * 0.95;
  }
  return Math.max(blended, joined);
}

/** How much the query's coverage of a text counts, against the reverse. */
const TEXT_QUERY_SIDE = 0.85;

/**
 * How well the query matches a longer text (an address, remarks), 0–1. Mostly
 * how much of the query is in the text, partly how much of the text the query
 * covers: one common word somewhere in a long address is a weak match.
 */
export function textSimilarity(
  query: Prepared,
  text: Prepared,
  weight: WordWeight,
  cache?: WordCache,
): number {
  if (!query.tokens.length || !text.tokens.length) return 0;
  return tokenSet(query.tokens, text.tokens, weight, TEXT_QUERY_SIDE, cache, query.partial);
}

/**
 * How informative a query is, 0–1: the sum of its word weights against
 * `reference` (about the weight of a word used in 20 rows), with words under
 * four letters counting for less. "a", "al", "co ltd" and "mohammed" are weak
 * evidence however well they match, so their scores are scaled down.
 */
export function informativeness(
  tokens: readonly string[],
  weight: WordWeight,
  reference: number,
): number {
  let sum = 0;
  for (const t of tokens) sum += weight(t) * Math.min(1, t.length / 4);
  return Math.min(1, sum / reference);
}

// ── Turning similarities into scores ─────────────────────────────────────

export type MatchField = "name" | "identifier" | "address" | "remarks";

/**
 * Field priority: name > identifier > address > remarks. A name or an
 * exact identifier can reach 100; an address or remarks match is capped
 * below, so with equal text the name match ranks first.
 */
export const FIELD_MAX: Record<MatchField, number> = {
  name: 100,
  identifier: 100,
  address: 90,
  remarks: 85,
};

/** Points off for a weak alias (OFAC's "low quality" a.k.a.). */
export const WEAK_ALIAS_PENALTY = 10;

/** Points off when the match needed transliteration (lossy). */
export const TRANSLITERATION_PENALTY = 3;

/**
 * The default minimum score. On the golden set, 85 loses 6 % of the expected
 * matches and 75 lets in about four times as many false positives
 * (docs/design.md has the table; `pnpm golden` measures it again).
 */
export const DEFAULT_MIN_SCORE = 80;

export function toScore(
  similarity: number,
  field: MatchField,
  opts: { weak?: boolean; transliterated?: boolean } = {},
): number {
  let score = similarity * FIELD_MAX[field];
  if (opts.weak) score -= WEAK_ALIAS_PENALTY;
  if (opts.transliterated) score -= TRANSLITERATION_PENALTY;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export type ScoreLabel = "strong" | "possible" | "weak";

/** The plain-language label shown with a score. */
export function scoreLabel(score: number): ScoreLabel {
  if (score >= 90) return "strong";
  if (score >= 75) return "possible";
  return "weak";
}

// ── Highlighting ──────────────────────────────────────────────────────────

/**
 * Character ranges [start, end) of the words in `display` (the text as the
 * source writes it) that match a query word, for highlighting. Each display
 * word is normalized on its own, so ranges point into the original string.
 */
export function highlightRanges(
  display: string,
  queryTokens: readonly string[],
  normalize: (s: string) => string,
  minSimilarity = 0.8,
): [number, number][] {
  const ranges: [number, number][] = [];
  if (!queryTokens.length) return ranges;
  for (const m of display.matchAll(/[\p{L}\p{N}\p{M}'’ʼ]+/gu)) {
    const word = normalize(m[0]);
    if (!word) continue;
    const parts = word.split(" ");
    const hit = parts.some((p) =>
      queryTokens.some((q) => wordSimilarity(q, p, true) >= minSimilarity),
    );
    const joined = parts.join("");
    if (hit || queryTokens.join("") === joined) {
      const start = m.index ?? 0;
      ranges.push([start, start + m[0].length]);
    }
  }
  return ranges;
}
