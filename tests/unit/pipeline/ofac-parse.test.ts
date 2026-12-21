import { describe, expect, it } from "vitest";
import { parseOfacXml } from "../../../pipeline/datasets/ofac-sdn/parse.ts";
import { Entity } from "../../../src/lib/schema.ts";
import { fixtureEntity, parseFixture, parseFragments } from "../helpers.ts";

const ALL_FIXTURES = [
  "person",
  "person-v2",
  "organization",
  "vessel",
  "aircraft",
  "native-script",
  "weak-alias",
  "date-ranges",
  "missing-fields",
  "added",
  "delisted",
];

describe("OFAC parser: every fixture", () => {
  it.each(ALL_FIXTURES)("%s validates against the entity schema", async (name) => {
    const entity = await fixtureEntity(name);
    const result = Entity.safeParse(entity);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it("reads dataAsOf as a date", async () => {
    const { info } = await parseFixture(["person"], "2026-12-18");
    expect(info.dataAsOf).toBe("2026-12-18");
  });

  it("parses a multi-entity document in source order with no warnings", async () => {
    const { entities, info } = await parseFixture(["vessel", "person", "aircraft"]);
    expect(entities.map((e) => e.sourceId)).toEqual(["1003", "1001", "1004"]);
    expect(info.warnings).toEqual([]);
    expect(info.stats.entities).toBe(3);
  });
});

describe("OFAC parser: person", () => {
  it("maps kind, programs, authorities, dates and remarks", async () => {
    const e = await fixtureEntity("person");
    expect(e).toMatchObject({
      id: "ofac-sdn:1001",
      dataset: "ofac-sdn",
      sourceId: "1001",
      kind: "person",
      name: "SAMPLE, Johnathan Quincy",
      programs: ["IRAN-EO13902", "SDGT"],
      sanctionTypes: ["Block"],
      legalAuthorities: ["Executive Order 13224 (Terrorism)"],
      listedOn: "2015-06-01",
      countries: ["IR", "LB"],
      remarks: "Fictional entity for tests.",
    });
  });

  it("puts the primary name first, then aliases by source id, with parts", async () => {
    const e = await fixtureEntity("person");
    expect(e.names).toEqual([
      {
        full: "SAMPLE, Johnathan Quincy",
        parts: { given: "Johnathan", middle: "Quincy", family: "SAMPLE" },
        type: "primary",
        weak: false,
        script: "Latn",
      },
      {
        full: "SAMPLE, John Q.",
        parts: { family: "SAMPLE" },
        type: "aka",
        weak: false,
        script: "Latn",
      },
      {
        full: "EXAMPLOV, Ivan",
        parts: { given: "Ivan", family: "EXAMPLOV" },
        type: "fka",
        weak: false,
        script: "Latn",
      },
    ]);
  });

  it("does not count the <name> inside <identityDocument> as a name", async () => {
    const { entities, info } = await parseFixture(["person"]);
    expect(entities[0]?.names).toHaveLength(3);
    expect(info.stats.names).toBe(3);
    expect(info.stats.nameTranslations).toBe(3);
    expect(info.stats.identityDocuments).toBe(2);
  });

  it("maps identity documents with country and dates", async () => {
    const e = await fixtureEntity("person");
    expect(e.identifiers).toEqual([
      {
        type: "Passport",
        number: "A1234567",
        numberNormalized: "A1234567",
        country: "LB",
        issued: "2010-01-02",
        expires: "2020-01-01",
      },
      {
        type: "National ID No.",
        number: "123-456-789",
        numberNormalized: "123456789",
        country: "IR",
      },
    ]);
  });

  it("maps features to facts, title first, with country names normalized", async () => {
    const e = await fixtureEntity("person");
    expect(e.facts).toEqual([
      { type: "Title", value: "Director of Example Procurement" },
      {
        type: "Birth date",
        value: "15 Mar 1980",
        date: { from: "1980-03-15", to: "1980-03-15", approximate: false },
      },
      { type: "Place of birth", value: "Beirut, Lebanon" },
      { type: "Nationality", value: "Lebanon" },
      { type: "Gender", value: "Male" },
      { type: "Citizenship", value: "Iran" },
    ]);
  });

  it("maps addresses and relationships", async () => {
    const e = await fixtureEntity("person");
    expect(e.addresses).toEqual([
      {
        full: "12 Example Street, Tehran, Iran",
        street: "12 Example Street",
        city: "Tehran",
        country: "IR",
      },
    ]);
    expect(e.relationships).toEqual([
      {
        type: "Leader or official of",
        targetId: "ofac-sdn:1002",
        targetName: "EXAMPLE TRADING COMPANY LLC",
      },
    ]);
  });
});

describe("OFAC parser: organization", () => {
  it("orders addresses by source id and keeps other-script versions as translations", async () => {
    const e = await fixtureEntity("organization");
    expect(e.addresses).toEqual([
      {
        full: "Office 1204, Example Tower, Sheikh Zayed Road, Dubai, United Arab Emirates",
        street: "Office 1204, Example Tower, Sheikh Zayed Road",
        city: "Dubai",
        country: "AE",
        translations: ["مكتب 1204، برج المثال, دبي, United Arab Emirates"],
      },
      {
        full: '7 Sample Lane, Office "B", Moscow, Moscow Oblast, 123456, Russia',
        street: '7 Sample Lane, Office "B"',
        city: "Moscow",
        region: "Moscow Oblast",
        postalCode: "123456",
        country: "RU",
      },
    ]);
    expect(e.countries).toEqual(["AE", "RU"]);
  });

  it("decodes XML entities in names and does not keep whole-name parts", async () => {
    const e = await fixtureEntity("organization");
    expect(e.names.map((n) => [n.type, n.full])).toEqual([
      ["primary", "EXAMPLE TRADING COMPANY LLC"],
      ["aka", "EXTRACO"],
      ["fka", "EXAMPLE IMPORT & EXPORT CO."],
    ]);
    expect(e.names[0]?.parts).toBeUndefined();
  });

  it("turns SWIFT/BIC and wallet features into identifiers, with notes", async () => {
    const e = await fixtureEntity("organization");
    expect(e.identifiers).toEqual([
      {
        type: "Business Registration Document #",
        number: "BR-0042",
        numberNormalized: "BR0042",
        country: "AE",
        note: "Marked not valid by the source; Issued by Dubai Chamber of Commerce; Issued in Dubai; Expired",
      },
      { type: "SWIFT/BIC", number: "EXTR AE DX", numberNormalized: "EXTRAEDX" },
      {
        type: "Digital currency address - XBT",
        number: "1ExampleWa11etAddressForTests0001",
        numberNormalized: "1EXAMPLEWA11ETADDRESSFORTESTS0001",
        note: "This address is associated with only one fork: BCH.",
      },
    ]);
  });

  it("maps organization facts", async () => {
    const e = await fixtureEntity("organization");
    expect(e.facts.map((f) => f.type)).toEqual([
      "Established",
      "Organization type",
      "Website",
      "Secondary sanctions risk",
    ]);
    expect(e.facts[0]?.date).toEqual({ from: "2009-05-01", to: "2009-05-01", approximate: false });
  });
});

describe("OFAC parser: vessel", () => {
  it("drops an empty address and counts it", async () => {
    const { entities, info } = await parseFixture(["vessel"]);
    expect(entities[0]?.addresses).toEqual([]);
    expect(info.stats.emptyAddresses).toBe(1);
  });

  it("maps vessel identifiers and facts", async () => {
    const e = await fixtureEntity("vessel");
    expect(e.kind).toBe("vessel");
    expect(e.identifiers.map((i) => [i.type, i.numberNormalized])).toEqual([
      ["Vessel Registration Identification", "IMO9999991"],
      ["MMSI", "355000001"],
      ["Call sign", "3EXA9"],
    ]);
    expect(e.facts.map((f) => [f.type, f.value])).toEqual([
      ["Vessel flag", "Panama"],
      ["Former vessel flag", "Liberia"],
      ["Other vessel flag", "Mozambique (False)"],
      ["Vessel type", "Crude Oil Tanker"],
      ["Gross registered tonnage", "81,000"],
      ["Year of build", "2001"],
      ["Vessel owner", "Example Shipping Ltd"],
    ]);
  });

  it("counts the current flag as a country, but not former or false flags", async () => {
    const e = await fixtureEntity("vessel");
    expect(e.countries).toEqual(["PA"]);
  });
});

describe("OFAC parser: aircraft", () => {
  it("maps aircraft identifiers, a year-only date and registration country", async () => {
    const e = await fixtureEntity("aircraft");
    expect(e.kind).toBe("aircraft");
    expect(e.identifiers.map((i) => i.type)).toEqual([
      "Aircraft construction number",
      "Aircraft MSN",
      "Tail number",
      "Previous tail number",
    ]);
    expect(e.facts).toContainEqual({
      type: "Manufacture date",
      value: "1991",
      date: { from: "1991-01-01", to: "1991-12-31", approximate: false },
    });
    expect(e.facts).toContainEqual({ type: "Nationality of registration", value: "Iran" });
    expect(e.countries).toEqual(["IR"]);
    expect(e.addresses).toEqual([]);
  });
});

describe("OFAC parser: native script", () => {
  it("keeps every translation as a name with an ISO 15924 script, Latin primary first", async () => {
    const e = await fixtureEntity("native-script");
    expect(e.name).toBe("OBRAZTSOV, Pavel Ivanovich");
    expect(e.names).toEqual([
      {
        full: "OBRAZTSOV, Pavel Ivanovich",
        parts: { given: "Pavel", family: "Obraztsov", patronymic: "Ivanovich" },
        type: "primary",
        weak: false,
        script: "Latn",
      },
      {
        full: "ОБРАЗЦОВ, Павел Иванович",
        parts: { given: "Павел", family: "Образцов", patronymic: "Иванович" },
        type: "primary",
        weak: false,
        script: "Cyrl",
      },
      { full: "奥布拉兹佐夫·帕维尔", type: "aka", weak: false, script: "Hans" },
    ]);
  });

  it("keeps a native-script address as a translation", async () => {
    const e = await fixtureEntity("native-script");
    expect(e.addresses).toEqual([
      {
        full: "Saint Petersburg, Russia",
        city: "Saint Petersburg",
        country: "RU",
        translations: ["Санкт-Петербург, Russia"],
      },
    ]);
  });
});

describe("OFAC parser: weak alias", () => {
  it("flags low-quality aliases as weak and maps N.K.A.", async () => {
    const e = await fixtureEntity("weak-alias");
    expect(e.names.map((n) => [n.full, n.type, n.weak])).toEqual([
      ["NORTHWIND EXAMPLE BANK", "primary", false],
      ["NEB", "aka", true],
      ["NORTHWIND BANK OF EXAMPLE", "aka", false],
      ["NWE BANK", "nka", false],
    ]);
    expect(e.countries).toEqual(["KP"]);
  });
});

describe("OFAC parser: date ranges", () => {
  it("maps ranges, approximate dates and partial dates", async () => {
    const e = await fixtureEntity("date-ranges");
    const births = e.facts.filter((f) => f.type === "Birth date");
    expect(births).toEqual([
      {
        type: "Birth date",
        value: "1955 to 1957",
        date: { from: "1955-01-01", to: "1957-12-31", approximate: false },
      },
      {
        type: "Birth date",
        value: "circa 1951",
        date: { from: "1951-01-01", to: "1951-12-31", approximate: true },
      },
      {
        type: "Birth date",
        value: "Mar 1960",
        date: { from: "1960-03-01", to: "1960-03-31", approximate: false },
      },
    ]);
  });

  it("keeps a feature comment as the fact's note", async () => {
    const e = await fixtureEntity("date-ranges");
    expect(e.facts).toContainEqual({
      type: "Place of birth",
      value: "Damascus, Syria",
      note: "Alt. POB",
    });
  });

  it("keeps relationships to entities that are not in the file", async () => {
    const e = await fixtureEntity("date-ranges");
    expect(e.relationships.map((r) => r.targetId)).toEqual(["ofac-sdn:1001", "ofac-sdn:99999"]);
  });
});

describe("OFAC parser: missing fields", () => {
  it("builds the full name from first and last name when formattedFullName is missing", async () => {
    const e = await fixtureEntity("missing-fields");
    expect(e.name).toBe("NOMINAL, Max");
  });

  it("handles empty sections and picks the SDN List date", async () => {
    const e = await fixtureEntity("missing-fields");
    expect(e).toMatchObject({
      legalAuthorities: [],
      identifiers: [],
      facts: [],
      relationships: [],
      listedOn: "2003-06-27",
    });
    expect(e.remarks).toBeUndefined();
  });

  it("drops an address that only says 'undetermined' and maps Kosovo by name", async () => {
    const e = await fixtureEntity("missing-fields");
    expect(e.addresses).toEqual([{ full: "Pristina, Kosovo", city: "Pristina", country: "XK" }]);
    expect(e.countries).toEqual(["XK"]);
  });
});

describe("OFAC parser: errors and warnings", () => {
  const minimal = (id: string, inner: string) => `
    <entity id="${id}">
      <generalInfo><entityType refId="601">Entity</entityType></generalInfo>
      <sanctionsLists><sanctionsList refId="1550" datePublished="2020-01-01">SDN List</sanctionsList></sanctionsLists>
      <sanctionsPrograms><sanctionsProgram>SDGT</sanctionsProgram></sanctionsPrograms>
      <sanctionsTypes><sanctionsType>Block</sanctionsType></sanctionsTypes>
      <names><name id="1"><isPrimary>true</isPrimary><isLowQuality>false</isLowQuality>
        <translations><translation id="1"><isPrimary>true</isPrimary><script>Latin</script>
          <formattedFullName>  SPACED   OUT
            NAME </formattedFullName></translation></translations></name></names>
      ${inner}
    </entity>`;

  it("collapses whitespace in text", async () => {
    const { entities } = await parseFragments([minimal("1", "")]);
    expect(entities[0]?.name).toBe("SPACED OUT NAME");
  });

  it("keeps an unknown feature type as a fact with a tidied label, and warns", async () => {
    const { entities, info } = await parseFragments([
      minimal(
        "1",
        `<features><feature id="1"><type featureTypeId="999">Brand New Thing:</type>
          <value>Something</value></feature></features>`,
      ),
    ]);
    expect(entities[0]?.facts).toEqual([{ type: "Brand New Thing", value: "Something" }]);
    expect(info.warnings).toContain('unmapped feature type "Brand New Thing:" (kept as a fact)');
  });

  it("maps any digital currency type as an identifier", async () => {
    const { entities, info } = await parseFragments([
      minimal(
        "1",
        `<features><feature id="1"><type>Digital Currency Address - NEWCOIN</type>
          <value>abc-123</value></feature></features>`,
      ),
    ]);
    expect(entities[0]?.identifiers).toEqual([
      { type: "Digital currency address - NEWCOIN", number: "abc-123", numberNormalized: "ABC123" },
    ]);
    expect(info.warnings).toEqual([]);
  });

  it("counts repeated warnings instead of listing each", async () => {
    const odd = `<features><feature id="1"><type>Odd</type><value>x</value></feature></features>`;
    const { info } = await parseFragments([minimal("1", odd), minimal("2", odd)]);
    expect(info.warnings).toEqual(['unmapped feature type "Odd" (kept as a fact) (×2)']);
  });

  it("skips a relationship with no target name, with a warning", async () => {
    const { entities, info } = await parseFragments([
      minimal(
        "1",
        `<relationships><relationship id="1"><type>Providing support to</type>
          <relatedEntity entityId="12870" /></relationship></relationships>`,
      ),
    ]);
    expect(entities[0]?.relationships).toEqual([]);
    expect(info.warnings).toEqual(["relationship with no target id or name skipped"]);
  });

  it("throws on an unknown entity type", async () => {
    const xml = minimal("1", "").replace(">Entity<", ">Spaceship<");
    await expect(parseFragments([xml])).rejects.toThrow('unknown entity type "Spaceship"');
  });

  it("throws on malformed XML", async () => {
    await expect(parseFragments(["<entity id='1'><generalInfo></entity>"])).rejects.toThrow();
  });

  it("throws if dataAsOf is missing", async () => {
    const result = parseOfacXml(["<sanctionsData><entities/></sanctionsData>"]);
    for await (const _ of result.entities) {
      // drain
    }
    expect(() => result.info()).toThrow("dataAsOf");
  });

  it("refuses info() before the entities are read", () => {
    const result = parseOfacXml(["<sanctionsData/>"]);
    expect(() => result.info()).toThrow("only available after");
  });
});
