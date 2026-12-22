import { describe, expect, it } from "vitest";
import { normalizeText } from "../../src/lib/normalize.ts";
import {
  editDistance,
  highlightRanges,
  idfWeights,
  jaroWinkler,
  nameSimilarity,
  prepare,
  scoreLabel,
  similarityBound,
  skeleton,
  textSimilarity,
  toScore,
  uniformWeights,
  WordCache,
  wordSimilarity,
} from "../../src/lib/score.ts";

const p = (s: string, partial = false) => prepare(normalizeText(s), partial);

describe("jaroWinkler", () => {
  it("matches the textbook values", () => {
    expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 3);
    expect(jaroWinkler("dixon", "dicksonx")).toBeCloseTo(0.813, 3);
    expect(jaroWinkler("abc", "abc")).toBe(1);
    expect(jaroWinkler("abc", "xyz")).toBe(0);
    expect(jaroWinkler("", "abc")).toBe(0);
  });
});

describe("editDistance", () => {
  it("counts insertions, deletions, substitutions and adjacent swaps", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("rosneft", "rosnfet")).toBe(1);
    expect(editDistance("un", "jung")).toBe(2);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("same", "same")).toBe(0);
  });
});

describe("similarityBound", () => {
  it("is never below the similarity it bounds", () => {
    const words = ["putin", "puttin", "pushkin", "vladimir", "un", "jung", "hezbolah", "hizballah"];
    for (const a of words) {
      for (const b of words) {
        const exact =
          (jaroWinkler(a, b) + 1 - editDistance(a, b) / Math.max(a.length, b.length)) / 2;
        expect(similarityBound(a, b)).toBeGreaterThanOrEqual(exact - 1e-9);
      }
    }
  });
});

describe("wordSimilarity", () => {
  it("rates one typo high and a different word low", () => {
    expect(wordSimilarity("puttin", "putin")).toBeGreaterThan(0.85);
    expect(wordSimilarity("pushkin", "putin")).toBeLessThan(0.75);
    expect(wordSimilarity("gol", "xyz")).toBe(0);
  });
  it("gives prefix credit only when asked", () => {
    expect(wordSimilarity("vlad", "vladimir", true)).toBeGreaterThan(0.85);
    expect(wordSimilarity("vlad", "vladimir")).toBeLessThan(
      wordSimilarity("vlad", "vladimir", true),
    );
  });
  it("matches transliteration variants by consonant skeleton", () => {
    expect(skeleton("hizballah")).toBe(skeleton("hezbolah"));
    expect(skeleton("mohammed")).toBe(skeleton("muhammad"));
    expect(skeleton("bashar")).not.toBe(skeleton("bushra"));
    expect(skeleton("osama")).toBe(""); // too few consonants to say anything
    expect(wordSimilarity("hezbolah", "hizballah")).toBeGreaterThanOrEqual(0.9);
  });
  it("caches the same values it computes", () => {
    const cache = new WordCache();
    expect(cache.get("putin", "puttin")).toBe(wordSimilarity("putin", "puttin"));
    expect(cache.get("vlad", "vladimir", true)).toBe(wordSimilarity("vlad", "vladimir", true));
  });
});

describe("nameSimilarity", () => {
  const w = uniformWeights;
  it("ignores word order", () => {
    expect(nameSimilarity(p("putin vladimir"), p("PUTIN, Vladimir"), w)).toBe(1);
    expect(nameSimilarity(p("vladimir putin"), p("PUTIN, Vladimir"), w)).toBeGreaterThan(0.95);
  });
  it("scores a query contained in a longer name well, a partial overlap lower", () => {
    const full = nameSimilarity(p("vladimir putin"), p("PUTIN, Vladimir Vladimirovich"), w);
    const other = nameSimilarity(p("vladimir putin"), p("POTANIN, Vladimir Olegovich"), w);
    expect(full).toBeGreaterThan(0.85);
    expect(other).toBeLessThan(full - 0.1);
  });
  it("matches names written joined or split", () => {
    expect(nameSimilarity(p("alqaida"), p("AL QA'IDA"), w)).toBeGreaterThan(0.95);
  });
  it("weights rare words over common ones", () => {
    const weight = idfWeights({ vladimir: 300, vladimirovich: 200 }, 50_000);
    const sameSurname = nameSimilarity(p("vladimir putin"), p("putin ivan"), weight);
    const sameGiven = nameSimilarity(p("vladimir putin"), p("vladimir gugnin"), weight);
    expect(sameSurname).toBeGreaterThan(sameGiven);
  });
});

describe("textSimilarity", () => {
  it("is high when the query is all in the text", () => {
    const sim = textSimilarity(
      p("pasir putih prison"),
      p("Pasir Putih Prison, Nusa Kambangan Island, Indonesia"),
      uniformWeights,
    );
    expect(sim).toBeGreaterThan(0.85);
    expect(textSimilarity(p("example"), p("unrelated words here"), uniformWeights)).toBe(0);
  });
});

describe("toScore and scoreLabel", () => {
  it("applies field caps and penalties", () => {
    expect(toScore(1, "name")).toBe(100);
    expect(toScore(1, "name", { weak: true })).toBe(90);
    expect(toScore(1, "name", { transliterated: true })).toBe(97);
    expect(toScore(1, "address")).toBe(90);
    expect(toScore(1, "remarks")).toBe(85);
    expect(toScore(0.5, "name", { weak: true })).toBe(40);
    expect(toScore(0, "name", { weak: true })).toBe(0);
  });
  it("labels scores in words", () => {
    expect(scoreLabel(100)).toBe("strong");
    expect(scoreLabel(90)).toBe("strong");
    expect(scoreLabel(80)).toBe("possible");
    expect(scoreLabel(74)).toBe("weak");
  });
});

describe("highlightRanges", () => {
  it("returns ranges into the original text", () => {
    const text = "PUTIN, Vladimir Vladimirovich";
    const ranges = highlightRanges(text, ["vladimir", "putin"], normalizeText);
    expect(ranges.map(([a, b]) => text.slice(a, b))).toEqual([
      "PUTIN",
      "Vladimir",
      "Vladimirovich",
    ]);
  });
  it("highlights a word with punctuation inside", () => {
    const text = "AL QA'IDA";
    expect(
      highlightRanges(text, ["qaida"], normalizeText).map(([a, b]) => text.slice(a, b)),
    ).toEqual(["QA'IDA"]);
  });
});
