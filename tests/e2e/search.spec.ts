// The search page against the fixture (69 fictional entities: 9 hand-made, 60 generated): search →
// result, filters and the fragment URL, history, shared links, the old ?q=
// addresses, the 404 form, CSV export, keyboard use, the live region, the
// loading / empty / error states, and printing.

import { readFile } from "node:fs/promises";
import { expect, type Page, type Request, test } from "@playwright/test";
import { BG, bodyBackground, expectNoAxeViolations, THEME_KEY, themes } from "./helpers.ts";

const results = (page: Page) => page.locator("#results-list > li");
const resultNames = (page: Page) => page.locator("#results-list .result-link");
const input = (page: Page) => page.getByRole("searchbox", { name: /Search names/ });

/** Open the search page and wait until every tier is loaded. */
async function open(page: Page, path = "./") {
  await page.goto(path);
  await expect(page.locator("#search-status")).toHaveAttribute("data-details", "ready");
}

async function search(page: Page, query: string) {
  await input(page).fill(query);
  await input(page).press("Enter");
  await expect(page.locator("#results-heading")).toContainText(`“${query}”`);
}

/** The search part of the address: the fragment, and no query string. */
const fragment = (page: Page) => {
  const url = new URL(page.url());
  expect(url.search).toBe("");
  return decodeURIComponent(url.hash.replace(/\+/g, " "));
};

/** Every request the page and its worker make. */
function recordRequests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on("request", (r) => seen.push(r));
  return seen;
}

/** Hold a request until release() is called. */
function hold(page: Page, pattern: string) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = page.route(pattern, async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return { ready, release: () => release() };
}

test.describe("searching", () => {
  test("a search shows scored, explained results that link to the entry", async ({ page }) => {
    await open(page);
    await search(page, "sample");
    await expect(page.locator("#results-heading")).toHaveText("2 results for “sample”");
    await expect(page.locator("#search-intro")).toBeHidden();

    const first = results(page).first();
    await expect(first.getByRole("link")).toHaveText("SEA EXAMPLE");
    await expect(first.getByRole("link")).toHaveAttribute(
      "href",
      "/SDN_Search/entity/ofac-sdn/1003/",
    );
    await expect(first.locator(".score")).toHaveText("Score 90 Strong");
    await expect(first.locator(".result-meta")).toHaveText(
      "Vessel · IRAN · Panama · Listed September 4, 2019",
    );
    await expect(first.locator(".result-match")).toHaveText(
      "Matched former name (f.k.a.): OCEAN SAMPLE",
    );
    await expect(first.locator("mark")).toHaveText("SAMPLE");
    // The label is in words, not only in color.
    await expect(results(page).nth(1).locator(".score-label")).toHaveText("Possible");
    // The link's description carries the score and the match for screen readers.
    await expect(first.getByRole("link")).toHaveAccessibleDescription(
      "Score 90 Strong Matched former name (f.k.a.): OCEAN SAMPLE",
    );

    // The result opens the entry's own page.
    await first.getByRole("link").click();
    await expect(page).toHaveURL(/\/SDN_Search\/entity\/ofac-sdn\/1003\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("SEA EXAMPLE");
    await expect(page.getByRole("cell", { name: "OCEAN SAMPLE" })).toBeVisible();
    // Back returns to the same search.
    await page.goBack();
    await expect(page.locator("#results-heading")).toHaveText("2 results for “sample”");
  });

  test("results come 50 at a time; Show more adds the rest and moves focus to them", async ({
    page,
  }) => {
    await open(page);
    await search(page, "crestline fleet");
    await expect(page.locator("#results-heading")).toHaveText("60 results for “crestline fleet”");
    await expect(results(page)).toHaveCount(50);
    const more = page.getByRole("button", { name: "Show more results (10 more)" });
    await expect(more).toBeVisible();
    await more.click();
    await expect(results(page)).toHaveCount(60);
    await expect(more).toBeHidden();
    await expect(resultNames(page).nth(50)).toBeFocused();
    await expect(resultNames(page).nth(50)).toHaveText("CRESTLINE FLEET 51 LIMITED");
  });

  test("the arrow keys reach Show more after the last shown result", async ({ page }) => {
    await open(page);
    await search(page, "crestline fleet");
    await resultNames(page).nth(49).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("button", { name: /Show more results/ })).toBeFocused();
  });

  test("results appear while typing, without pressing Enter", async ({ page }) => {
    await open(page);
    // The last word may be unfinished: "northwin" already finds NORTHWIND.
    await input(page).pressSequentially("northwin");
    await expect(resultNames(page)).toHaveText(["NORTHWIND EXAMPLE BANK"]);
  });

  test("ID numbers, addresses and other scripts are searched", async ({ page }) => {
    await open(page);
    await search(page, "A1234567");
    await expect(results(page).first().locator(".score")).toHaveText("Score 100 Strong");
    await expect(results(page).first().locator(".result-match")).toHaveText(
      "Matched ID number (Passport): A1234567",
    );
    await search(page, "IMO 9999991");
    await expect(resultNames(page)).toHaveText(["SEA EXAMPLE"]);
    await search(page, "tehran");
    await expect(results(page).first().locator(".result-match")).toContainText("Matched address:");
    await search(page, "ОБРАЗЦОВ");
    await expect(resultNames(page)).toHaveText(["OBRAZTSOV, Pavel Ivanovich"]);
  });

  test("an empty result explains itself and offers weaker matches", async ({ page }) => {
    await open(page);
    await search(page, "zzzzqqq");
    await expect(page.locator("#results-heading")).toHaveText("No results for “zzzzqqq”");
    await expect(page.locator("#results-empty")).toContainText("Nothing scored 80 or more.");
    await expect(page.locator("#results-empty")).toContainText("No result is not a clearance.");
    await expect(page.locator("#results-actions")).toBeHidden();
    await expect(page.getByRole("button", { name: "Clear filters" })).toBeHidden();

    await search(page, "example");
    await page.locator("#filters summary").click();
    await page.getByLabel("Country").selectOption({ label: "Kosovo" });
    await expect(page.locator("#results-empty")).toContainText(
      "Nothing matched with these filters, but 4 results match without them.",
    );
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(results(page)).toHaveCount(4);
    expect(fragment(page)).toBe("#q=example");

    await search(page, "zzzzqqq");
    await page.getByRole("button", { name: "Show weaker matches (minimum score 60)" }).click();
    expect(fragment(page)).toBe("#q=zzzzqqq&min=60");
    await expect(page.getByLabel("Minimum score")).toHaveValue("60");
  });

  test("clearing the box goes back to the introduction", async ({ page }) => {
    await open(page);
    await search(page, "sample");
    await input(page).fill("");
    await expect(page.locator("#results")).toBeHidden();
    await expect(page.locator("#search-intro")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
  });
});

test.describe("filters and the address", () => {
  test("filters narrow the results and are kept in the fragment", async ({ page }) => {
    await open(page);
    await search(page, "example");
    await expect(results(page)).toHaveCount(4);
    expect(fragment(page)).toBe("#q=example");

    await page.locator("#filters summary").click();
    await page.getByLabel("Type").selectOption({ label: "Organization" });
    await expect(results(page)).toHaveCount(3);
    expect(fragment(page)).toBe("#q=example&kind=organization");
    await expect(page.locator("#filter-count")).toHaveText("(1 active)");
    await expect(page.locator("#results-note")).toContainText(
      "filtered by type Organization. 4 results match without the filters.",
    );

    await page.getByLabel("Country").selectOption({ label: "United Arab Emirates" });
    await expect(resultNames(page)).toHaveText(["EXAMPLE TRADING COMPANY LLC"]);
    expect(fragment(page)).toBe("#q=example&kind=organization&country=AE");

    await page.getByRole("button", { name: "Reset filters" }).click();
    await expect(results(page)).toHaveCount(4);
    expect(fragment(page)).toBe("#q=example");

    await page.getByLabel("Program").selectOption("RUSSIA-EO14024");
    await expect(resultNames(page)).toHaveText(["NEW EXAMPLE HOLDINGS LIMITED"]);
    await page.getByLabel("Program").selectOption("");

    await page.getByLabel("Minimum score").fill("60");
    await page.getByLabel("Minimum score").press("Tab");
    await expect(results(page)).toHaveCount(5);
    expect(fragment(page)).toBe("#q=example&min=60");
    await expect(page.locator("#results-note")).toHaveText("Showing scores of 60 or more.");

    // A score outside 0–100 falls back to the default.
    await page.getByLabel("Minimum score").fill("250");
    await page.getByLabel("Minimum score").press("Tab");
    await expect(page.getByLabel("Minimum score")).toHaveValue("80");
    expect(fragment(page)).toBe("#q=example");
  });

  test("the back and forward buttons step through searches and filters", async ({ page }) => {
    await open(page);
    await search(page, "sample");
    await page.locator("#filters summary").click();
    await page.getByLabel("Type").selectOption("person");
    await expect(resultNames(page)).toHaveText(["SAMPLE, Johnathan Quincy"]);
    await input(page).fill("obraztsov");
    await input(page).press("Enter");
    await expect(resultNames(page)).toHaveText(["OBRAZTSOV, Pavel Ivanovich"]);

    await page.goBack();
    await expect(input(page)).toHaveValue("sample");
    await expect(page.getByLabel("Type")).toHaveValue("person");
    await expect(resultNames(page)).toHaveText(["SAMPLE, Johnathan Quincy"]);
    expect(fragment(page)).toBe("#q=sample&kind=person");

    await page.goBack();
    await expect(page.getByLabel("Type")).toHaveValue("");
    await expect(results(page)).toHaveCount(2);

    await page.goBack();
    await expect(input(page)).toHaveValue("");
    await expect(page.locator("#search-intro")).toBeVisible();

    await page.goForward();
    await page.goForward();
    await page.goForward();
    await expect(input(page)).toHaveValue("obraztsov");
    await expect(resultNames(page)).toHaveText(["OBRAZTSOV, Pavel Ivanovich"]);
  });

  test("typing makes one history entry per search, not per letter", async ({ page }) => {
    await open(page);
    await input(page).pressSequentially("bank");
    await expect(resultNames(page)).toHaveText(["NORTHWIND EXAMPLE BANK"]);
    expect(fragment(page)).toBe("#q=bank");
    await page.goBack();
    await expect(input(page)).toHaveValue("");
    expect(new URL(page.url()).hash).toBe("");
  });

  test("a reloaded or shared link restores the search", async ({ page, browser }) => {
    await open(page, "./#q=example&kind=organization&country=AE&min=70");
    await expect(input(page)).toHaveValue("example");
    await expect(page.locator("#filters")).toHaveAttribute("open", "");
    await expect(page.getByLabel("Type")).toHaveValue("organization");
    await expect(page.getByLabel("Country")).toHaveValue("AE");
    await expect(page.getByLabel("Minimum score")).toHaveValue("70");
    await expect(resultNames(page)).toHaveText(["EXAMPLE TRADING COMPANY LLC"]);

    await page.reload();
    await expect(resultNames(page)).toHaveText(["EXAMPLE TRADING COMPANY LLC"]);

    // A shared link, opened in a fresh browser: the search never reaches the server.
    const context = await browser.newContext();
    const other = await context.newPage();
    const requests = recordRequests(other);
    await other.goto(page.url());
    await expect(other.locator("#results-list .result-link")).toHaveText([
      "EXAMPLE TRADING COMPANY LLC",
    ]);
    expect(requests.filter((r) => /example|[?&]q=/.test(r.url())).map((r) => r.url())).toEqual([]);
    await context.close();
  });

  test("a hand-edited fragment runs the new search", async ({ page }) => {
    await open(page, "./#q=sample");
    await expect(results(page)).toHaveCount(2);
    await page.evaluate(() => {
      location.hash = "q=bank";
    });
    await expect(input(page)).toHaveValue("bank");
    await expect(resultNames(page)).toHaveText(["NORTHWIND EXAMPLE BANK"]);
  });

  test("unknown filter values in a link are dropped", async ({ page }) => {
    await open(page, "./#q=example&kind=spaceship&program=NOPE");
    await expect(results(page)).toHaveCount(4);
    expect(fragment(page)).toBe("#q=example");
  });

  test("the skip link does not clear the search", async ({ page }) => {
    await open(page, "./#q=sample");
    await expect(results(page)).toHaveCount(2);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
    await expect(results(page)).toHaveCount(2);
    await expect(input(page)).toHaveValue("sample");
  });

  test("an old ?q= address moves into the fragment", async ({ page }) => {
    await open(page, "./?q=sample&kind=person");
    await expect(page).toHaveURL(/\/SDN_Search\/#q=sample&kind=person$/);
    await expect(input(page)).toHaveValue("sample");
    await expect(resultNames(page)).toHaveText(["SAMPLE, Johnathan Quincy"]);
    // The redirect replaces the entry: Back never returns to the ?q= address.
    await page.goBack();
    expect(page.url()).not.toContain("q=");
  });
});

test.describe("the 404 page's search form", () => {
  test("lands on the search page with the search in the fragment, never in a request", async ({
    page,
  }) => {
    await page.goto("nope/");
    const requests = recordRequests(page);
    await page.getByLabel("Search the sanctions lists").fill("al-qaida bank");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/SDN_Search\/#q=al-qaida\+bank$/);
    await expect(page.getByRole("searchbox", { name: /Search names/ })).toHaveValue(
      "al-qaida bank",
    );
    await expect(page.locator("#results-heading")).toContainText("“al-qaida bank”");
    const leaks = requests.filter((r) => /qaida|[?&]q=/.test(r.url())).map((r) => r.url());
    expect(leaks).toEqual([]);
    expect(requests.some((r) => r.url().endsWith("/SDN_Search/"))).toBe(true);
  });

  test("without JavaScript, it opens the search page and sends no search", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("http://localhost:4321/SDN_Search/nope/");
    const requests = recordRequests(page);
    await page.getByLabel("Search the sanctions lists").fill("al-qaida");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/SDN_Search\/\??$/);
    await expect(page.getByText("Search needs JavaScript")).toBeVisible();
    expect(requests.map((r) => r.url()).filter((u) => u.includes("qaida"))).toEqual([]);
    await context.close();
  });
});

test.describe("CSV export and printing", () => {
  test("the CSV holds every result of the current search", async ({ page }) => {
    await open(page, "./#q=example&min=60");
    await expect(results(page)).toHaveCount(5);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download results (CSV)" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("sanctions-search-example-2026-12-04.csv");
    const bytes = await readFile((await download.path()) as string);
    expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    const lines = bytes.toString("utf8").split("\r\n");
    expect(lines[0]).toBe(
      "rank,score,label,name,kind,programs,countries,listed_on,matched_field,matched_text,match_detail,entity_id,dataset,data_as_of,url",
    );
    expect(lines).toHaveLength(7); // header, 5 rows, trailing empty line
    expect(lines[1]).toBe(
      "1,88,Possible,SEA EXAMPLE,Vessel,IRAN,PA,2019-09-04,name,SEA EXAMPLE,name,ofac-sdn:1003,ofac-sdn,2026-12-04,https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1003/",
    );
    const names = await resultNames(page).allTextContents();
    expect(lines.slice(1, 6).map((l) => l.split(",")[0])).toEqual(["1", "2", "3", "4", "5"]);
    for (const [i, name] of names.entries()) expect(lines[i + 1]).toContain(name);
  });

  test("the print layout shows the search, every result and its link", async ({ page }) => {
    await open(page, "./#q=sample&kind=person");
    await expect(results(page)).toHaveCount(1);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#search-form")).toBeHidden();
    await expect(page.locator("#search-status")).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    await expect(page.locator("#results-actions")).toBeHidden();
    await expect(page.locator("#print-summary")).toBeVisible();
    await expect(page.locator("#print-summary")).toContainText(
      "Search: “sample” · minimum score 80 · type Person",
    );
    await expect(page.locator("#print-summary")).toContainText("data as of 2026-12-04");
    await expect(results(page).first().locator(".result-url")).toHaveText(
      "https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1001/",
    );
    await page.emulateMedia({ media: "screen" });
    await expect(results(page).first().locator(".result-url")).toBeHidden();
  });
});

test.describe("keyboard", () => {
  test("/ focuses the search box; arrow keys move through the results", async ({ page }) => {
    await open(page);
    await page.locator("h1").click();
    await page.keyboard.press("/");
    await expect(input(page)).toBeFocused();
    await page.keyboard.type("example");
    await expect(results(page)).toHaveCount(4);
    // "/" typed in the box stays in the box.
    await page.keyboard.press("/");
    await expect(input(page)).toHaveValue("example/");
    await expect(page.locator("#results-heading")).toContainText("“example/”");
    await page.keyboard.press("Backspace");
    await expect(page.locator("#results-heading")).toHaveText("4 results for “example”");

    const links = resultNames(page);
    await page.keyboard.press("ArrowDown");
    await expect(links.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(links.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(links.nth(3)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(links.nth(3)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(links.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(input(page)).toBeFocused();

    // From a result, "/" goes back to the box with its text selected.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("/");
    await expect(input(page)).toBeFocused();
    await page.keyboard.type("bank");
    await expect(input(page)).toHaveValue("bank");

    await page.keyboard.press("Escape");
    await expect(input(page)).toHaveValue("");
    await expect(page.locator("#results")).toBeHidden();

    await page.keyboard.type("sample");
    await expect(results(page)).toHaveCount(2);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/entity\/ofac-sdn\/1003\/$/);
  });

  test("the filters work from the keyboard", async ({ page }) => {
    await open(page, "./#q=example");
    await page.locator("#filters summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#filters")).toHaveAttribute("open", "");
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Type")).toBeFocused();
    await page.getByLabel("Type").selectOption("vessel");
    await expect(resultNames(page)).toHaveText(["SEA EXAMPLE"]);
  });
});

test.describe("live region", () => {
  test("announces the number of results", async ({ page }) => {
    await open(page);
    const live = page.locator("#search-live");
    await expect(live).toHaveAttribute("role", "status");
    await expect(live).toHaveAttribute("aria-live", "polite");
    await search(page, "sample");
    await expect(live).toHaveText("2 results for “sample”.");
    await search(page, "bank");
    await expect(live).toHaveText("1 result for “bank”.");
    await page.locator("#filters summary").click();
    await page.getByLabel("Type").selectOption("person");
    await expect(live).toHaveText("No results for “bank”, filtered by type Person.");
    // While typing, the count is announced once typing pauses.
    await input(page).fill("");
    await input(page).pressSequentially("sample", { delay: 30 });
    await expect(live).toHaveText("1 result for “sample”, filtered by type Person.");
  });
});

test.describe("loading and errors", () => {
  test("says the index is loading, and runs a search typed meanwhile", async ({ page }) => {
    const names = hold(page, "**/search/names.*.json");
    await names.ready;
    await page.goto("./");
    const status = page.locator("#search-status");
    await expect(status).toHaveAttribute("data-names", "loading");
    await expect(page.locator("#search-status-text")).toContainText("Loading the search index");
    await expect(page.locator("#search-status-text")).toContainText(
      "On a slow connection the first search can take 15 seconds or more",
    );
    await expect(page.getByRole("progressbar", { name: "Search index loaded" })).toBeVisible();

    await input(page).fill("sample");
    await expect(page.locator("#search-status-text")).toContainText(
      "yours will run as soon as names have loaded",
    );
    await expect(page.locator("#search-live")).toHaveText(
      "The search index is still loading. Results will follow.",
    );
    await expect(results(page)).toHaveCount(0);

    names.release();
    await expect(results(page)).toHaveCount(2);
    await expect(page.getByRole("progressbar")).toBeHidden();
  });

  test("searches names first, then again once IDs and addresses arrive", async ({ page }) => {
    const details = hold(page, "**/search/places.*.json");
    await details.ready;
    await page.goto("./#q=A1234567");
    await expect(page.locator("#search-status-text")).toHaveText(
      "Searching names; ID numbers, addresses & remarks loading…",
    );
    await expect(page.locator("#results-heading")).toHaveText("No results for “A1234567”");
    await expect(page.locator("#results-note")).toContainText(
      "Names only so far: ID numbers, addresses and remarks are still loading",
    );

    details.release();
    await expect(resultNames(page)).toHaveText(["SAMPLE, Johnathan Quincy"]);
    await expect(page.locator("#results-note")).toBeHidden();
    await expect(page.locator("#search-status-text")).toHaveText(
      "Searching names, ID numbers, addresses and remarks of 69 entries.",
    );
  });

  test("results updated by tier 2 keep keyboard focus on the same entry", async ({ page }) => {
    const details = hold(page, "**/search/places.*.json");
    await details.ready;
    await page.goto("./#q=sample");
    await expect(results(page)).toHaveCount(2);
    await input(page).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(resultNames(page).nth(1)).toBeFocused();
    const focused = await resultNames(page).nth(1).getAttribute("href");

    details.release();
    await expect(page.locator("#search-status")).toHaveAttribute("data-details", "ready");
    await expect(page.locator("#results-note")).toBeHidden();
    await expect(page.locator(`#results-list a[href="${focused}"]`)).toBeFocused();
  });

  test("an index that fails to load shows an error and the downloads", async ({ page }) => {
    await page.route("**/search/names.*.json", (route) => route.fulfill({ status: 500 }));
    await page.goto("./#q=sample");
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("The search index could not be loaded");
    await expect(alert).toContainText("HTTP 500");
    await expect(alert.getByRole("link", { name: "downloads" })).toHaveAttribute(
      "href",
      "/SDN_Search/data/",
    );
    await expect(page.locator("#search-status")).toBeHidden();
    await expect(page.locator("#results")).toBeHidden();
  });

  test("details that fail to load leave name search working", async ({ page }) => {
    await page.route("**/search/ids.*.json", (route) => route.fulfill({ status: 404 }));
    await page.goto("./#q=sample");
    await expect(page.locator("#search-status")).toHaveAttribute("data-details", "error");
    await expect(page.locator("#search-status-text")).toContainText("Searching names only");
    await expect(results(page)).toHaveCount(2);
  });
});

// axe in every state of the search page, in the project's system theme and
// with the opposite theme saved (a different CSS path, see pages.spec.ts).
const STATES: { name: string; setup: (page: Page) => Promise<void> }[] = [
  {
    name: "loading",
    setup: async (page) => {
      const names = hold(page, "**/search/names.*.json");
      await names.ready;
      await page.goto("./#q=sample");
      await expect(page.locator("#search-status")).toHaveAttribute("data-names", "loading");
    },
  },
  {
    name: "names only (details loading)",
    setup: async (page) => {
      const details = hold(page, "**/search/places.*.json");
      await details.ready;
      await page.goto("./#q=sample");
      await expect(page.locator("#results-note")).toContainText("Names only so far");
    },
  },
  {
    name: "results",
    setup: async (page) => {
      await open(page, "./#q=example&min=60");
      await expect(results(page)).toHaveCount(5);
    },
  },
  {
    name: "empty",
    setup: async (page) => {
      await open(page, "./#q=zzzzqqq&kind=person");
      await expect(page.locator("#results-empty")).toBeVisible();
    },
  },
  {
    name: "filters open",
    setup: async (page) => {
      await open(page, "./#q=example");
      await page.locator("#filters summary").click();
      await page.getByLabel("Type").selectOption("organization");
      await expect(results(page)).toHaveCount(3);
      await input(page).focus();
    },
  },
  {
    name: "error",
    setup: async (page) => {
      await page.route("**/search/names.*.json", (route) => route.fulfill({ status: 500 }));
      await page.goto("./#q=sample");
      await expect(page.getByRole("alert")).toBeVisible();
    },
  },
];

test.describe("accessibility", () => {
  for (const state of STATES) {
    test(`no axe violations: ${state.name}, system theme`, async ({ page }, info) => {
      await state.setup(page);
      expect(await bodyBackground(page)).toBe(BG[themes(info.project.name).system]);
      await expectNoAxeViolations(page);
    });

    test(`no axe violations: ${state.name}, opposite theme saved`, async ({ page }, info) => {
      const { opposite } = themes(info.project.name);
      await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
        key: THEME_KEY,
        value: opposite,
      });
      await state.setup(page);
      expect(await bodyBackground(page)).toBe(BG[opposite]);
      await expectNoAxeViolations(page);
    });
  }
});
