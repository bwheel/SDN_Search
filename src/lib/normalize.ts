// Normalization shared by the index build and the browser.
//
// normalizeText() is the canonical form every name, address and query goes
// through before it is indexed or compared. It never throws and never
// produces syntax: punctuation only ever becomes a space (or nothing, for
// apostrophes), so `al-qaida` and `O'Brien` are ordinary text.
//
// transliterate() adds an ASCII reading of non-Latin text, so `Путин` and
// `putin` meet. It takes the character table as an argument: the build passes
// `any-ascii`, the browser passes the tables the build exported from it
// (translitTable()), so both produce the same output. The browser fetches a
// table only when a query needs it (5 KB gzipped for alphabets, 73 KB for CJK);
// the whole package would add 219 KB gzipped to every visit.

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

/**
 * Every exact-lookup key for an ID number: its normalized form, plus the bare
 * digits of an IMO ship number ("IMO 9187629" is also found as "9187629").
 */
export function identifierLookupKeys(number: string): string[] {
  const key = normalizeIdentifier(number);
  if (!key) return [];
  const imo = /^IMO(\d{7})$/.exec(key);
  return imo?.[1] ? [key, imo[1]] : [key];
}

/**
 * Letters that case folding and decomposition leave alone but that readers
 * treat as plain letters, plus Greek final sigma and the Arabic/Persian
 * letter variants that are spelled interchangeably in names.
 */
const FOLD: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  ħ: "h",
  ŧ: "t",
  ŀ: "l",
  ə: "e",
  ς: "σ",
  "\u0649": "\u064A", // ى alef maksura → ي yeh
  "\u06CC": "\u064A", // ی Farsi yeh → ي
  "\u06A9": "\u0643", // ک keheh → ك kaf
  "\u0629": "\u0647", // ة teh marbuta → ه heh
  "\u0671": "\u0627", // ٱ alef wasla → ا
  "\u0640": "", // ـ tatweel (elongation)
};
const FOLD_RE = new RegExp(`[${Object.keys(FOLD).join("")}]`, "gu");

/**
 * Combining marks are stripped only where they are accents on an alphabet
 * (é → e, й → и, Greek tonos, Hebrew points, Arabic harakat and hamza). In
 * other scripts a mark changes the letter or carries the vowel: Japanese
 * dakuten (が ≠ か), Indic vowel signs, Thai. Those are kept.
 * Marks with no base letter (after a space, or at the start) are dropped.
 */
const STRIP_MARKS =
  /(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Georgian}\p{Script=Common}])\p{M}+|(?<![\p{L}\p{N}\p{M}])\p{M}+/gu;

/** Arabic-Indic and Persian digits; NFKC does not map them to ASCII. */
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/gu;
const arabicDigit = (c: string) => String((c.codePointAt(0) ?? 0) & 0xf);

/** Apostrophe-like characters, dropped so "O'Brien" and "Qa'ida" stay one word. */
const APOSTROPHES = /['`´\u2018\u2019\u201B\u02B9\u02BB\u02BC\u02BE\u02BF\u2032]/gu;

/** Anything that is not part of a word. */
const SEPARATORS = /[^\p{L}\p{N}\p{M}]+/gu;

/** Everything up to splitting into words: NFKC, case, folds, accents, controls, digits. */
function fold(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(FOLD_RE, (c) => FOLD[c] ?? c)
    .normalize("NFD")
    .replace(STRIP_MARKS, "")
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "") // zero-width joiners, bidi controls, soft hyphens
    .replace(ARABIC_DIGITS, arabicDigit);
}

const words = (s: string) => s.replace(SEPARATORS, " ").trim().replace(/ +/g, " ");

/**
 * The canonical form: NFKC, lower case, accents stripped (see STRIP_MARKS),
 * apostrophes removed, any other punctuation turned into a space, whitespace
 * collapsed. "Al-Qa'ida, S.A." → "al qaida s a". Never throws.
 */
export function normalizeText(input: string): string {
  return words(fold(input).replace(APOSTROPHES, ""));
}

/**
 * Extra index terms for a name with punctuation inside words, so a search
 * finds it however the punctuation is typed: "AL-QA'IDA" is also indexed as
 * "alqaida" (joined) and "qa", "ida" (split). Empty if there is nothing extra.
 */
export function punctuationVariants(input: string): string[] {
  const folded = fold(input);
  const canonical = new Set(words(folded.replace(APOSTROPHES, "")).split(" "));
  const joined = words(folded.replace(/[^\p{L}\p{N}\p{M}\s]+/gu, "")).split(" ");
  const split = words(folded).split(" ");
  const extra = new Set<string>();
  for (const t of [...joined, ...split]) if (t && !canonical.has(t)) extra.add(t);
  return [...extra];
}

/** True if the text has letters in a script other than Latin. */
export function hasNonLatin(input: string): boolean {
  return /[^\P{L}\p{Script=Latin}]/u.test(input);
}

/**
 * Scripts written without spaces between words, one syllable or word per
 * character. Their transliterations are spaced apart so each syllable is a
 * token: 习近平 → "xi jin ping", which meets "XI Jinping".
 */
const SYLLABIC =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Yi}]/u;

/** Maps one character to ASCII (any-ascii's contract). */
export type ToAscii = (char: string) => string;

/**
 * ASCII reading of normalized text with non-Latin letters, in canonical form;
 * "" when there is nothing to transliterate or the result is the same.
 * Characters the table does not know are dropped.
 */
export function transliterate(normalized: string, toAscii: ToAscii): string {
  if (!hasNonLatin(normalized)) return "";
  let out = "";
  for (const c of normalized) {
    if (c.charCodeAt(0) < 0x80) out += c;
    else if (SYLLABIC.test(c)) out += ` ${toAscii(c)} `;
    else out += toAscii(c);
  }
  const result = normalizeText(out);
  return result === normalized ? "" : result;
}

// ── Transliteration tables for the browser ────────────────────────────────

/**
 * The Unicode blocks (code point >> 8) the browser can transliterate, in
 * groups it loads on demand: a query only fetches the group its characters
 * need. Latin text needs neither.
 */
export const TRANSLIT_GROUPS: Record<string, readonly number[]> = {
  // Latin extensions, Greek, Cyrillic, Armenian, Hebrew, Arabic, Syriac,
  // Thaana, Georgian, Arabic presentation forms.
  alphabetic: [
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x10, 0x1c, 0x1e, 0x1f, 0x2d, 0xa6, 0xfb,
    0xfc, 0xfd, 0xfe,
  ],
  // Hangul, kana, CJK unified ideographs.
  cjk: [
    0x11,
    0x30,
    0x31,
    ...Array.from({ length: 0xa0 - 0x34 }, (_, i) => 0x34 + i),
    ...Array.from({ length: 0xd8 - 0xac }, (_, i) => 0xac + i),
    0xf9,
    0xfa,
  ],
};

/** A group of blocks, each a tab-separated list of 256 transliterations. */
export type TranslitGroup = Record<string, string>;

/** Export the tables for a group from a full transliterator (the build's any-ascii). */
export function exportTranslitGroup(blocks: readonly number[], toAscii: ToAscii): TranslitGroup {
  const out: TranslitGroup = {};
  for (const block of blocks) {
    const row: string[] = [];
    for (let lo = 0; lo < 256; lo++) {
      const cp = (block << 8) | lo;
      // Surrogates and noncharacters have no string form of their own.
      row.push(cp >= 0xd800 && cp <= 0xdfff ? "" : toAscii(String.fromCodePoint(cp)));
    }
    out[block.toString(16)] = row.join("\t");
  }
  return out;
}

/** The group a character's block belongs to, if any. */
export function translitGroupOf(char: string): string | undefined {
  const block = (char.codePointAt(0) ?? 0) >> 8;
  for (const [name, blocks] of Object.entries(TRANSLIT_GROUPS)) {
    if (blocks.includes(block)) return name;
  }
  return undefined;
}

/** A ToAscii backed by exported groups; unknown characters map to "". */
export function translitTable(groups: readonly TranslitGroup[]): ToAscii {
  const rows = new Map<number, string[]>();
  for (const group of groups) {
    for (const [block, row] of Object.entries(group))
      rows.set(Number.parseInt(block, 16), row.split("\t"));
  }
  return (char) => {
    const cp = char.codePointAt(0) ?? 0;
    if (cp < 0x80) return char;
    return rows.get(cp >> 8)?.[cp & 0xff] ?? "";
  };
}
