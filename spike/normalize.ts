// SPIKE: prototype of the §6 normalization. Phase 2 replaces this with
// src/lib/normalize.ts. Kept dependency-free so the same logic can be copied
// into the browser benchmark (spike/bench/core.js).

/** NFKC, case-fold, strip diacritics, punctuation → space, collapse whitespace. */
export function normalize(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** True if the string has letters outside Basic Latin + Latin-1/Extended. */
export function hasNonLatin(input: string): boolean {
  return /[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}\s]/u.test(input);
}
