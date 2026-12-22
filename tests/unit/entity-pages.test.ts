// What the entity and change pages show: reverse relationships, history,
// field and script names, fact groups, RSS items and the sitemap rules.

import { describe, expect, it } from "vitest";
import { ofacSdn } from "../../pipeline/datasets/ofac-sdn/adapter.ts";
import { buildFixture } from "../../pipeline/fixture.ts";
import {
  changeCounts,
  countsText,
  countsWords,
  fieldList,
  groupFacts,
  historyIndex,
  inboundRelations,
  orderedNames,
  scriptName,
  sortedByName,
  splitFacts,
} from "../../src/lib/entity-view.ts";
import { FEED_NAMES_PER_GROUP, feedItem } from "../../src/lib/feed.ts";
import type { ChangeLog, ChangeSet } from "../../src/lib/schema.ts";
import { isEntityUrl, sitemapFilter, tombstonePaths } from "../../src/lib/sitemap.ts";
import { makeEntity } from "./factories.ts";
import { tempDir } from "./helpers.ts";

const rel = (type: string, target: string) => ({
  type,
  targetId: `ofac-sdn:${target}`,
  targetName: `ENTITY ${target}`,
});

describe("inboundRelations", () => {
  it("lists, for each target, the entries that name it, sorted by type then name", () => {
    const owner = makeEntity("1");
    const b = makeEntity("2", {
      name: "BETA",
      relationships: [rel("Owned or Controlled By", "1")],
    });
    const a = makeEntity("3", {
      name: "ALPHA",
      relationships: [rel("Owned or Controlled By", "1")],
    });
    const c = makeEntity("4", {
      name: "AARDVARK",
      relationships: [rel("Providing support to", "1")],
    });
    const offList = makeEntity("5", { relationships: [rel("Associate Of", "99999")] });
    const inbound = inboundRelations([owner, b, a, c, offList]);
    expect(inbound.get("ofac-sdn:1")).toEqual([
      { id: "ofac-sdn:3", name: "ALPHA", type: "Owned or Controlled By" },
      { id: "ofac-sdn:2", name: "BETA", type: "Owned or Controlled By" },
      { id: "ofac-sdn:4", name: "AARDVARK", type: "Providing support to" },
    ]);
    // Off-list targets are indexed too; the page only renders ids it has.
    expect(inbound.get("ofac-sdn:99999")).toHaveLength(1);
    expect(inbound.has("ofac-sdn:2")).toBe(false);
  });

  it("skips self-references and repeats of the same relationship", () => {
    const e = makeEntity("1", { relationships: [rel("Associate Of", "1")] });
    const twice = makeEntity("2", {
      relationships: [
        rel("Associate Of", "1"),
        rel("Associate Of", "1"),
        rel("Family member of", "1"),
      ],
    });
    expect(
      inboundRelations([e, twice])
        .get("ofac-sdn:1")
        ?.map((r) => r.type),
    ).toEqual(["Associate Of", "Family member of"]);
  });
});

const set = (over: Partial<ChangeSet> = {}): ChangeSet => ({
  dataAsOf: "2026-12-04",
  previousDataAsOf: "2026-11-27",
  added: [],
  removed: [],
  modified: [],
  ...over,
});

describe("historyIndex", () => {
  it("collects each entry's changes, newest first", () => {
    const logs: ChangeLog[] = [
      {
        date: "2026-12-04",
        datasets: {
          "ofac-sdn": set({
            removed: [{ id: "ofac-sdn:2", name: "TWO" }],
            modified: [{ id: "ofac-sdn:1", name: "ONE", fields: ["names", "addresses"] }],
          }),
        },
      },
      {
        date: "2026-11-27",
        datasets: { "ofac-sdn": set({ added: [{ id: "ofac-sdn:1", name: "ONE" }] }) },
      },
    ];
    const history = historyIndex(logs);
    expect(history.get("ofac-sdn:1")).toEqual([
      { date: "2026-12-04", action: "modified", fields: ["names", "addresses"] },
      { date: "2026-11-27", action: "added", fields: [] },
    ]);
    expect(history.get("ofac-sdn:2")).toEqual([
      { date: "2026-12-04", action: "removed", fields: [] },
    ]);
  });
});

describe("labels", () => {
  it("names changed fields in words", () => {
    expect(fieldList(["names", "identifiers", "facts", "somethingNew"])).toBe(
      "names and aliases, identity documents, details, somethingNew",
    );
  });

  it("writes counts as signs and as words", () => {
    const counts = changeCounts(
      set({
        added: [{ id: "ofac-sdn:1", name: "A" }],
        modified: [{ id: "ofac-sdn:2", name: "B", fields: [] }],
      }),
    );
    expect(countsText(counts)).toBe("+1 \u22120 ~1");
    expect(countsWords(counts)).toBe("1 added, 0 removed, 1 changed");
  });

  it("groups thousands in counts", () => {
    const counts = { added: 1511, removed: 800, modified: 4532 };
    expect(countsText(counts)).toBe("+1,511 \u2212800 ~4,532");
    expect(countsWords(counts)).toBe("1,511 added, 800 removed, 4,532 changed");
  });

  it("sorts change-log names alphabetically, ignoring case, accents and punctuation", () => {
    const refs = [
      { id: "ofac-sdn:8", name: "'ABD AL-NASIR, Hajji" },
      { id: "ofac-sdn:5", name: "zeta trading" },
      { id: "ofac-sdn:1", name: "FLEET 10 LIMITED" },
      { id: "ofac-sdn:4", name: "Émile BANK" },
      { id: "ofac-sdn:2", name: "FLEET 2 LIMITED" },
      { id: "ofac-sdn:9", name: "ALPHA" },
      { id: "ofac-sdn:3", name: "ALPHA" },
      { id: "ofac-sdn:7", name: "alpha" },
    ];
    expect(sortedByName(refs).map((r) => r.id)).toEqual([
      "ofac-sdn:8",
      "ofac-sdn:3",
      "ofac-sdn:9",
      "ofac-sdn:7",
      "ofac-sdn:4",
      "ofac-sdn:2",
      "ofac-sdn:1",
      "ofac-sdn:5",
    ]);
    // The input is left as it was.
    expect(refs[0]?.id).toBe("ofac-sdn:8");
  });

  it("names scripts in English, spelling out Chinese", () => {
    expect(scriptName("Cyrl")).toBe("Cyrillic");
    expect(scriptName("Arab")).toBe("Arabic");
    expect(scriptName("Hans")).toBe("Chinese (simplified)");
    expect(scriptName("Hant")).toBe("Chinese (traditional)");
    expect(scriptName(undefined)).toBe("");
  });

  it("orders names primary first, strong before weak, otherwise as the source has them", () => {
    const n = (full: string, type: "primary" | "aka" | "fka", weak = false) => ({
      full,
      type,
      weak,
    });
    expect(
      orderedNames([
        n("F", "fka"),
        n("W", "aka", true),
        n("A", "aka"),
        n("P", "primary"),
        n("B", "aka"),
      ]).map((x) => x.full),
    ).toEqual(["P", "A", "B", "W", "F"]);
  });
});

describe("facts", () => {
  it("groups facts by type in first-seen order", () => {
    const groups = groupFacts([
      { type: "Birth date", value: "1960" },
      { type: "Nationality", value: "Iran" },
      { type: "Birth date", value: "1961" },
    ]);
    expect(groups.map((g) => [g.type, g.facts.length])).toEqual([
      ["Birth date", 2],
      ["Nationality", 1],
    ]);
  });

  it("keeps notes about the sanctions apart from details about the entry", () => {
    const { details, sanctions } = splitFacts([
      { type: "Website", value: "example.test" },
      { type: "Secondary sanctions risk", value: "x" },
      { type: "Additional sanctions information", value: "x" },
      { type: "Executive Order 13846 information", value: "x" },
      {
        type: "Transactions prohibited for persons owned or controlled by U.S. financial institutions",
        value: "x",
      },
      { type: "Listing date (EO 14024 Directive 2)", value: "x" },
      { type: "CAATSA Section 235 information", value: "x" },
      { type: "Vessel flag", value: "Panama" },
    ]);
    expect(details.map((g) => g.type)).toEqual(["Website", "Vessel flag"]);
    expect(sanctions).toHaveLength(6);
  });
});

describe("feedItem", () => {
  const ctx = {
    siteUrl: "https://example.test/sss/",
    listName: () => "OFAC SDN",
    pagePath: (id: string) => (id.endsWith(":404") ? null : `entity/ofac-sdn/${id.split(":")[1]}/`),
  };

  it("titles the item with the counts and links each name", () => {
    const item = feedItem(
      {
        date: "2026-12-04",
        datasets: {
          "ofac-sdn": set({
            added: [{ id: "ofac-sdn:1", name: "A & <B>" }],
            removed: [{ id: "ofac-sdn:404", name: "GONE" }],
            modified: [{ id: "ofac-sdn:2", name: "C", fields: ["remarks"] }],
          }),
        },
      },
      ctx,
    );
    expect(item.title).toBe("OFAC SDN +1 \u22121 ~1 (December 4, 2026)");
    expect(item.link).toBe("https://example.test/sss/changes/2026-12-04/");
    expect(item.pubDate.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(item.content).toContain(
      '<li><a href="https://example.test/sss/entity/ofac-sdn/1/">A &#38; &#60;B&#62;</a></li>',
    );
    expect(item.content).toContain("<li>GONE</li>");
    expect(item.content).toContain("C</a>: remarks</li>");
  });

  it("cuts long lists with a link to the date's page", () => {
    const added = Array.from({ length: FEED_NAMES_PER_GROUP + 7 }, (_, i) => ({
      id: `ofac-sdn:${i + 1}`,
      name: `N${i + 1}`,
    }));
    const item = feedItem({ date: "2026-12-04", datasets: { "ofac-sdn": set({ added }) } }, ctx);
    expect(item.content.match(/<li>/g)).toHaveLength(FEED_NAMES_PER_GROUP + 1);
    expect(item.content).toContain(
      '<a href="https://example.test/sss/changes/2026-12-04/">and 7 more</a>',
    );
  });
});

describe("sitemap rules", () => {
  it("leaves out the 404 page and tombstones, and puts entity pages in their own chunk", () => {
    const filter = sitemapFilter(new Set(["/SDN_Search/entity/ofac-sdn/1010/"]));
    expect(filter("https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1001/")).toBe(true);
    expect(filter("https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1010/")).toBe(false);
    expect(filter("https://bwheel.github.io/SDN_Search/404/")).toBe(false);
    expect(filter("https://bwheel.github.io/SDN_Search/changes/")).toBe(true);
    expect(isEntityUrl("https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1001/")).toBe(true);
    expect(isEntityUrl("https://bwheel.github.io/SDN_Search/changes/2026-12-04/")).toBe(false);
  });

  it("finds the tombstones of the snapshot the build uses", async () => {
    const dir = await tempDir();
    await buildFixture(dir, [ofacSdn]);
    const saved = process.env.SSS_DATA_DIR;
    process.env.SSS_DATA_DIR = dir;
    try {
      expect([...(await tombstonePaths("/SDN_Search"))]).toEqual([
        "/SDN_Search/entity/ofac-sdn/1010/",
      ]);
    } finally {
      if (saved === undefined) delete process.env.SSS_DATA_DIR;
      else process.env.SSS_DATA_DIR = saved;
    }
  });
});
