import anyAscii from "any-ascii";
import { describe, expect, it } from "vitest";
import {
  exportTranslitGroup,
  hasNonLatin,
  identifierLookupKeys,
  normalizeIdentifier,
  normalizeText,
  punctuationVariants,
  TRANSLIT_GROUPS,
  transliterate,
  translitGroupOf,
  translitTable,
} from "../../src/lib/normalize.ts";

describe("normalizeIdentifier", () => {
  it("keeps letters and digits only, upper case", () => {
    expect(normalizeIdentifier("ab 12-345/6")).toBe("AB123456");
    expect(normalizeIdentifier("ＡＢ１２")).toBe("AB12");
  });
});

describe("identifierLookupKeys", () => {
  it("adds the bare digits of an IMO number", () => {
    expect(identifierLookupKeys("IMO 9187629")).toEqual(["IMO9187629", "9187629"]);
    expect(identifierLookupKeys("imo-9187629")).toEqual(["IMO9187629", "9187629"]);
  });
  it("gives one key for anything else, none for empty", () => {
    expect(identifierLookupKeys("A1234567")).toEqual(["A1234567"]);
    expect(identifierLookupKeys("IMO 12345")).toEqual(["IMO12345"]);
    expect(identifierLookupKeys("--")).toEqual([]);
  });
});

describe("normalizeText", () => {
  it.each([
    ["Vladimir PUTIN", "vladimir putin"],
    ["  PUTIN,   Vladimir\tVladimirovich ", "putin vladimir vladimirovich"],
    ["Al-Qa'ida, S.A.", "al qaida s a"],
    ["O'Brien", "obrien"],
    ["O’Brien", "obrien"],
    ["Muʿammar al-Qaḏḏāfī", "muammar al qaddafi"],
    ["Nicolás Guzmán", "nicolas guzman"],
    ["Ørsted Łódź Straße", "orsted lodz strasse"],
    ["İstanbul", "istanbul"],
    ["ＡＢＣ　１２３", "abc 123"],
    ["١٢٣ ۴۵۶", "123 456"],
  ])("%j → %j", (input, expected) => {
    expect(normalizeText(input)).toBe(expected);
  });

  it("strips Cyrillic, Greek and Arabic diacritics", () => {
    expect(normalizeText("Сергей Ёлкин")).toBe("сергеи елкин");
    expect(normalizeText("Ἄννα Βασιλειάδης")).toBe("αννα βασιλειαδησ"); // final sigma folded
    expect(normalizeText("أُسامة")).toBe(normalizeText("اسامه"));
  });

  it("folds Arabic and Persian letter variants", () => {
    expect(normalizeText("علی")).toBe(normalizeText("علي"));
    expect(normalizeText("کریم")).toBe(normalizeText("كريم"));
    expect(normalizeText("مـحـمـد")).toBe("محمد");
  });

  it("keeps marks that change the letter: Japanese dakuten, Indic vowel signs", () => {
    expect(normalizeText("が")).toBe("が");
    expect(normalizeText("が")).not.toBe(normalizeText("か"));
    expect(normalizeText("हिन्दी")).toBe("हिन्दी");
  });

  it("drops bidi controls and zero-width characters", () => {
    expect(normalizeText("\u202Bדי. אי.\u202C")).toBe("די אי");
    expect(normalizeText("ab\u200Bcd\u00ADef")).toBe("abcdef");
  });

  it("never throws, whatever the punctuation", () => {
    const nasty = [
      "",
      "   ",
      "((()))",
      '"vladimir putin" AND NOT',
      "putin*",
      "a:b OR c^2 ~ -d +e",
      "\\",
      "\u0301abc",
      "\uD800",
      "🙂 emoji",
      "[]{}<>|&;$%@!?#=",
    ];
    for (const s of nasty) expect(() => normalizeText(s)).not.toThrow();
    expect(normalizeText("((()))")).toBe("");
    expect(normalizeText("putin*")).toBe("putin");
    expect(normalizeText("\u0301abc")).toBe("abc");
  });

  it("is idempotent", () => {
    for (const s of ["Al-Qa'ida", "ПУТИН, Владимир", "Βασιλειάδης", "习近平", "が"]) {
      expect(normalizeText(normalizeText(s))).toBe(normalizeText(s));
    }
  });
});

describe("punctuationVariants", () => {
  it("adds joined and split forms of words with inner punctuation", () => {
    expect(punctuationVariants("AL-QA'IDA").sort()).toEqual(["alqaida", "ida", "qa"]);
    expect(punctuationVariants("O'Brien").sort()).toEqual(["brien", "o"]);
    expect(punctuationVariants("PLAIN NAME")).toEqual([]);
  });
});

describe("transliterate", () => {
  it("reads non-Latin text in ASCII", () => {
    expect(transliterate(normalizeText("Путин Владимир"), anyAscii)).toBe("putin vladimir");
    expect(transliterate(normalizeText("ΒΑΣΙΛΕΙΑΔΗΣ"), anyAscii)).toBe("vasileiadis");
  });
  it("spaces out syllabic scripts so each syllable is a word", () => {
    expect(transliterate("习近平", anyAscii)).toBe("xi jin ping");
    expect(transliterate("김정은", anyAscii)).toBe("gim jeong eun");
  });
  it("returns '' for Latin text", () => {
    expect(transliterate("putin", anyAscii)).toBe("");
    expect(hasNonLatin("putin")).toBe(false);
    expect(hasNonLatin("путин")).toBe(true);
  });
  it("gives the same result from the exported browser tables as from any-ascii", () => {
    const groups = Object.values(TRANSLIT_GROUPS).map((b) => exportTranslitGroup(b, anyAscii));
    const table = translitTable(groups);
    for (const s of [
      "ПУТИН, Владимир",
      "بشار الأسد",
      "ΒΑΣΙΛΕΙΑΔΗΣ",
      "ივანიშვილი",
      "ՏԱԿՈ ՍՊԸ",
      "די אי אס",
      "神戸山口組",
      "김정은",
      "が かが",
    ]) {
      const n = normalizeText(s);
      expect(transliterate(n, table)).toBe(transliterate(n, anyAscii));
    }
  });
  it("assigns characters to the right group", () => {
    expect(translitGroupOf("п")).toBe("alphabetic");
    expect(translitGroupOf("習")).toBe("cjk");
    expect(translitGroupOf("김")).toBe("cjk");
    expect(translitGroupOf("🙂")).toBeUndefined();
  });
});
