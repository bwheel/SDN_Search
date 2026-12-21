import { describe, expect, it } from "vitest";
import {
  allCountries,
  countryName,
  isCountryCode,
  NON_ISO_CODES,
  nameKey,
  toCountryCode,
} from "../../src/lib/countries.ts";

describe("country table", () => {
  const countries = allCountries();

  it("holds the 249 ISO 3166-1 alpha-2 codes plus XK and AN", () => {
    expect(countries).toHaveLength(251);
    expect(countries.every((c) => /^[A-Z]{2}$/.test(c.code))).toBe(true);
  });

  it("uses only codes the platform's ICU knows as regions (apart from the non-ISO ones)", () => {
    const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    const unknown = countries
      .filter((c) => !NON_ISO_CODES.has(c.code))
      .filter((c) => regions.of(c.code) === undefined);
    expect(unknown).toEqual([]);
  });

  it("gives every code a distinct display name", () => {
    const keys = countries.map((c) => nameKey(c.name));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("maps every display name back to its code", () => {
    for (const c of countries) expect(toCountryCode(c.name)).toBe(c.code);
  });

  it("sorts by display name", () => {
    const names = countries.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });
});

describe("countryName / isCountryCode", () => {
  it("names known codes and passes unknown ones through", () => {
    expect(countryName("KP")).toBe("North Korea");
    expect(countryName("ZZ")).toBe("ZZ");
    expect(isCountryCode("XK")).toBe(true);
    expect(isCountryCode("ZZ")).toBe(false);
    expect(isCountryCode("toString")).toBe(false);
  });
});

describe("toCountryCode", () => {
  // OFAC COUNTRY reference values that have no ISO code, or an unusual label.
  it.each([
    ["Netherlands Antilles", "AN"],
    ["West Bank", "PS"],
    ["Kosovo", "XK"],
    ["Region: Northern Mali", "ML"],
    ["Region: Gaza", "PS"],
    ["Curacao", "CW"],
    ["Bahamas, The", "BS"],
    ["Burma", "MM"],
    ["Congo, Republic of the", "CG"],
    ["Congo, Democratic Republic of the", "CD"],
    ["Cote d Ivoire", "CI"],
    ["Korea, North", "KP"],
    ["Korea, South", "KR"],
    ["Man, Isle of", "IM"],
    ["Virgin Islands, British", "VG"],
    ["Macau", "MO"],
    ["Palestinian", "PS"],
    ["North Macedonia, The Republic of", "MK"],
    ["The Gambia", "GM"],
    ["Czech Republic", "CZ"],
    ["Cabo Verde", "CV"],
  ])("OFAC label %s → %s", (label, code) => {
    expect(toCountryCode(label)).toBe(code);
  });

  // Free-text vessel flag values seen in the SDN file.
  it.each([
    ["Democratic People's Republic of Korea", "KP"],
    ["St. Kitts and Nevis", "KN"],
    ["St Kitts & Nevis", "KN"],
    ["St. Vincent and Grenadines", "VC"],
    ["Sao Tome & Principe", "ST"],
    ["Republic of Palau", "PW"],
    ["British Virgin Islands", "VG"],
    ["Isle of Man", "IM"],
    ["Eswatini", "SZ"],
    ["PANAMA", "PA"],
    ["Turkey", "TR"],
    ["Crimea", "UA"],
  ])("flag value %s → %s", (label, code) => {
    expect(toCountryCode(label)).toBe(code);
  });

  it("accepts codes in any case", () => {
    expect(toCountryCode("ru")).toBe("RU");
    expect(toCountryCode(" GB ")).toBe("GB");
  });

  it.each(["undetermined", "Unknown", "None Identified", "", "Atlantis", "UK"])(
    "returns undefined for %j",
    (label) => {
      expect(toCountryCode(label)).toBeUndefined();
    },
  );

  it("returns undefined for null and undefined", () => {
    expect(toCountryCode(undefined)).toBeUndefined();
    expect(toCountryCode(null)).toBeUndefined();
  });
});
