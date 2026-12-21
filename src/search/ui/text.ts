// Text helpers for the match explanation: cutting long text down to the part
// that matched, and splitting it into plain and highlighted pieces.

export type Range = readonly [number, number];

export interface Piece {
  text: string;
  mark: boolean;
}

/** Merge overlapping or touching ranges, clamp them to [0, length], and sort them. */
export function cleanRanges(ranges: readonly Range[], length: number): [number, number][] {
  const sorted = ranges
    .map(([a, b]): [number, number] => [Math.max(0, a), Math.min(length, b)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Split text into plain and highlighted pieces. */
export function pieces(text: string, ranges: readonly Range[]): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const [a, b] of cleanRanges(ranges, text.length)) {
    if (a > at) out.push({ text: text.slice(at, a), mark: false });
    out.push({ text: text.slice(a, b), mark: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: false });
  return out;
}

export interface Snippet {
  text: string;
  ranges: [number, number][];
  /** Text was cut at the start / at the end. */
  before: boolean;
  after: boolean;
}

/**
 * At most about `max` characters of `text`, around its first highlighted
 * range, cut at word boundaries. Short text comes back whole.
 */
export function snippet(text: string, ranges: readonly Range[], max = 180): Snippet {
  const clean = cleanRanges(ranges, text.length);
  if (text.length <= max) return { text, ranges: clean, before: false, after: false };
  const first = clean[0] ?? [0, 0];
  // Start a little before the first match, so it has some context.
  let start = Math.max(0, Math.min(first[0] - Math.floor(max / 4), text.length - max));
  let end = Math.min(text.length, start + max);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < first[0]) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > Math.max(start, first[1])) end = space;
  }
  return {
    text: text.slice(start, end),
    ranges: clean
      .filter(([a, b]) => a >= start && b <= end)
      .map(([a, b]): [number, number] => [a - start, b - start]),
    before: start > 0,
    after: end < text.length,
  };
}
