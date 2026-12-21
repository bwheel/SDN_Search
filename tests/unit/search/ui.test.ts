// The search page's pure parts: fragment state, the old ?q= migration,
// snippets and highlight pieces, labels and the CSV export.

import { describe, expect, it } from "vitest";
import { MULTI_SEPARATOR } from "../../../src/lib/downloads.ts";
import { DEFAULT_MIN_SCORE } from "../../../src/lib/score.ts";
import type { SearchResult } from "../../../src/search/engine.ts";
import { csvCell, csvFileName, RESULT_COLUMNS, resultsCsv } from "../../../src/search/ui/csv.ts";
import { matchLabel } from "../../../src/search/ui/labels.ts";
import {
  DEFAULT_MIN,
  EMPTY_STATE,
  hasFilters,
  MAX_QUERY_LENGTH,
  migrateLegacyQuery,
  parseFragment,
  parseMin,
  sameState,
  toFragment,
} from "../../../src/search/ui/state.ts";
import { cleanRanges, pieces, snippet } from "../../../src/search/ui/text.ts";

describe("fragment state", () => {
  it("uses the scorer's default minimum score", () => {
    expect(DEFAULT_MIN).toBe(DEFAULT_MIN_SCORE);
  });

  it("round-trips every key, leaving defaults out", () => {
    const state = {
      q: "vladimir putin",
      kind: "person",
      program: "RUSSIA-EO14024",
      country: "RU",
      min: 70,
    };
    const fragment = toFragment(state);
    expect(fragment).toBe("q=vladimir+putin&kind=person&program=RUSSIA-EO14024&country=RU&min=70");
    expect(parseFragment(`#${fragment}`)).toEqual(state);
    expect(toFragment({ ...EMPTY_STATE, q: "putin" })).toBe("q=putin");
    expect(toFragment(EMPTY_STATE)).toBe("");
  });

  it("encodes punctuation and other scripts safely", () => {
    for (const q of ["al-qaida", "O'Brien & Sons", "a=b#c?d", "Путин", "习近平", "50% + 1"]) {
      const fragment = toFragment({ ...EMPTY_STATE, q });
      expect(fragment).not.toMatch(/[#?\s]/);
      expect(parseFragment(`#${fragment}`)?.q).toBe(q);
    }
  });

  it("reads an empty fragment as the empty search", () => {
    expect(parseFragment("")).toEqual(EMPTY_STATE);
    expect(parseFragment("#")).toEqual(EMPTY_STATE);
  });

  it("ignores in-page links that hold no search", () => {
    expect(parseFragment("#main")).toBeNull();
    expect(parseFragment("#filters")).toBeNull();
    expect(parseFragment("#q=")).toEqual(EMPTY_STATE);
  });

  it("falls back to the default for a bad minimum score", () => {
    expect(parseMin("75")).toBe(75);
    expect(parseMin("0")).toBe(0);
    expect(parseMin("100")).toBe(100);
    for (const bad of ["101", "-5", "7.5", "abc", "", null, undefined]) {
      expect(parseMin(bad)).toBe(DEFAULT_MIN);
    }
    expect(parseFragment("#q=x&min=999")?.min).toBe(DEFAULT_MIN);
  });

  it("cuts very long queries", () => {
    const q = "x".repeat(MAX_QUERY_LENGTH + 50);
    expect(parseFragment(`#q=${q}`)?.q).toHaveLength(MAX_QUERY_LENGTH);
  });

  it("compares states and spots filters", () => {
    expect(sameState({ ...EMPTY_STATE }, EMPTY_STATE)).toBe(true);
    expect(sameState({ ...EMPTY_STATE, q: "a" }, EMPTY_STATE)).toBe(false);
    expect(hasFilters({ ...EMPTY_STATE, q: "a" })).toBe(false);
    expect(hasFilters({ ...EMPTY_STATE, country: "IR" })).toBe(true);
    expect(hasFilters({ ...EMPTY_STATE, min: 60 })).toBe(true);
  });
});

describe("migrateLegacyQuery", () => {
  const loc = (search: string, hash = "") => ({ pathname: "/SDN_Search/", search, hash });

  it("moves an old ?q= search into the fragment", () => {
    expect(migrateLegacyQuery(loc("?q=putin"))).toBe("/SDN_Search/#q=putin");
    expect(migrateLegacyQuery(loc("?q=vladimir+putin&kind=person&min=70"))).toBe(
      "/SDN_Search/#q=vladimir+putin&kind=person&min=70",
    );
  });

  it("keeps other query parameters", () => {
    expect(migrateLegacyQuery(loc("?utm_source=x&q=putin"))).toBe(
      "/SDN_Search/?utm_source=x#q=putin",
    );
  });

  it("lets a search already in the fragment win", () => {
    expect(migrateLegacyQuery(loc("?q=old", "#q=new"))).toBe("/SDN_Search/#q=new");
    expect(migrateLegacyQuery(loc("?q=old", "#main"))).toBe("/SDN_Search/#q=old");
  });

  it("leaves addresses without search keys alone", () => {
    expect(migrateLegacyQuery(loc(""))).toBeNull();
    expect(migrateLegacyQuery(loc("?utm_source=x"))).toBeNull();
  });

  it("drops an empty old search entirely", () => {
    expect(migrateLegacyQuery(loc("?q="))).toBe("/SDN_Search/");
  });
});

describe("highlight pieces and snippets", () => {
  it("merges, clamps and sorts ranges", () => {
    expect(
      cleanRanges(
        [
          [5, 8],
          [0, 2],
          [1, 3],
          [8, 9],
          [20, 30],
        ],
        10,
      ),
    ).toEqual([
      [0, 3],
      [5, 9],
    ]);
  });

  it("splits text into plain and marked pieces", () => {
    expect(pieces("SAMPLE, John Q.", [[8, 12]])).toEqual([
      { text: "SAMPLE, ", mark: false },
      { text: "John", mark: true },
      { text: " Q.", mark: false },
    ]);
    expect(pieces("abc", [])).toEqual([{ text: "abc", mark: false }]);
    expect(pieces("abc", [[0, 3]])).toEqual([{ text: "abc", mark: true }]);
  });

  it("keeps short text whole", () => {
    expect(snippet("48 Example Avenue", [[3, 10]])).toEqual({
      text: "48 Example Avenue",
      ranges: [[3, 10]],
      before: false,
      after: false,
    });
  });

  it("cuts long text around the first match, at word boundaries", () => {
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`);
    const text = words.join(" ");
    const start = text.indexOf("word50");
    const cut = snippet(text, [[start, start + 6]], 60);
    expect(cut.before).toBe(true);
    expect(cut.after).toBe(true);
    expect(cut.text.length).toBeLessThanOrEqual(60);
    expect(cut.text).toMatch(/^word\d+ /);
    expect(cut.text).toMatch(/ word\d+$/);
    const [range] = cut.ranges;
    expect(range && cut.text.slice(range[0], range[1])).toBe("word50");
  });
});

describe("matchLabel", () => {
  it("names the field, alias type, weak flag and transliteration", () => {
    expect(matchLabel({ field: "name", nameType: "primary" })).toBe("name");
    expect(matchLabel({ field: "name", nameType: "aka" })).toBe("alias (a.k.a.)");
    expect(matchLabel({ field: "name", nameType: "aka", weak: true })).toBe("weak alias (a.k.a.)");
    expect(matchLabel({ field: "name", nameType: "fka" })).toBe("former name (f.k.a.)");
    expect(matchLabel({ field: "name", nameType: "primary", transliterated: true })).toBe(
      "name, via transliteration",
    );
    expect(matchLabel({ field: "identifier", idType: "Passport" })).toBe("ID number (Passport)");
    expect(matchLabel({ field: "address" })).toBe("address");
    expect(matchLabel({ field: "remarks" })).toBe("remarks");
  });
});

describe("CSV export", () => {
  const result = (over: Partial<SearchResult["entity"]> = {}, match?: SearchResult["match"]) =>
    ({
      entity: {
        id: "ofac-sdn:1001",
        dataset: "ofac-sdn",
        sourceId: "1001",
        name: "SAMPLE, Johnathan Quincy",
        kind: "person",
        programs: ["IRAN-EO13902", "SDGT"],
        countries: ["IR", "LB"],
        listedOn: "2015-06-01",
        ...over,
      },
      score: 96,
      label: "strong",
      match: match ?? {
        field: "name",
        text: "SAMPLE, John Q.",
        ranges: [[8, 12]],
        nameType: "aka",
        weak: false,
      },
    }) satisfies SearchResult;
  const context = {
    siteUrl: "https://bwheel.github.io/SDN_Search/",
    dataAsOf: { "ofac-sdn": "2026-12-18" },
  };

  it("writes a header and one row per result, CRLF, no BOM", () => {
    const csv = resultsCsv(
      [result(), result({ id: "ofac-sdn:1002", sourceId: "1002", name: "EXAMPLE CO" })],
      context,
    );
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(4); // header, two rows, trailing empty
    expect(lines[0]).toBe(RESULT_COLUMNS.join(","));
    expect(lines[1]).toBe(
      [
        "1",
        "96",
        "Strong",
        '"SAMPLE, Johnathan Quincy"',
        "Person",
        `IRAN-EO13902${MULTI_SEPARATOR}SDGT`,
        `IR${MULTI_SEPARATOR}LB`,
        "2015-06-01",
        "name",
        '"SAMPLE, John Q."',
        "alias (a.k.a.)",
        "ofac-sdn:1001",
        "ofac-sdn",
        "2026-12-18",
        "https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1001/",
      ].join(","),
    );
    expect(lines[2]?.startsWith("2,")).toBe(true);
  });

  it("quotes and neutralizes formula-like cells", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-x")).toBe("'-x");
    expect(csvCell("@sum")).toBe("'@sum");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(undefined)).toBe("");
  });

  it("names the file after the search and data date", () => {
    expect(csvFileName("Vladimir Putin", "2026-12-18")).toBe(
      "sanctions-search-vladimir-putin-2026-12-18.csv",
    );
    expect(csvFileName("al-Qa'ida / AQ", "2026-12-18")).toBe(
      "sanctions-search-al-qa-ida-aq-2026-12-18.csv",
    );
    expect(csvFileName("Путин", "")).toBe("sanctions-search-путин.csv");
    expect(csvFileName("!!!", "2026-12-18")).toBe("sanctions-search-results-2026-12-18.csv");
  });
});
