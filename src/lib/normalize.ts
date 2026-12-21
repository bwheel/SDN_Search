// Normalization shared by the pipeline and the site. Phase 1 needs only the
// identifier form; Phase 2 adds the §6 text normalization here.

/**
 * Exact-lookup form of an ID number: NFKC, upper case, and every character
 * that is not a letter or digit removed. "AB 12-345/6" → "AB123456".
 */
export function normalizeIdentifier(number: string): string {
  return number
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}
