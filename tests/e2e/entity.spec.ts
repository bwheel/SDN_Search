// Entity and tombstone pages against the fixture (PLAN.md §7.2, §10):
// header and official record, each section, relationships both ways,
// history, tombstones, printing, and axe on the page shapes the route
// template has (pages.spec.ts covers 1001 and the tombstone in every theme).

import { expect, type Page, test } from "@playwright/test";
import { expectNoAxeViolations, THEME_KEY, themes } from "./helpers.ts";

const section = (page: Page, name: string) => page.getByRole("region", { name });
const rows = (page: Page, name: string) => section(page, name).locator("tbody tr");

test.describe("entity page", () => {
  test("the header names the entry, its list and the official record", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1001/");
    await expect(page).toHaveTitle("SAMPLE, Johnathan Quincy · Super Sanctions Search");
    await expect(page.locator(".entity-badge")).toHaveText("Person");
    const facts = page.locator(".entity-head dl");
    await expect(facts).toContainText("ProgramsIRAN-EO13902, SDGT");
    await expect(facts).toContainText("Listed onJune 1, 2015");
    await expect(facts).toContainText("CountriesIran, Lebanon");
    await expect(facts).toContainText("Entry ID1001");
    const official = page.getByRole("link", {
      name: "Official record on the OFAC Sanctions List Search",
    });
    await expect(official).toHaveAttribute(
      "href",
      "https://sanctionssearch.ofac.treas.gov/Details.aspx?id=1001",
    );
    await expect(page.locator(".entity-verify")).toContainText("as of December 4, 2026");
    await page.getByRole("link", { name: "OFAC SDN list" }).click();
    await expect(page).toHaveURL(/\/data\/ofac-sdn\/$/);
  });

  test("names, documents, addresses, details and remarks are listed", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1001/");
    await expect(rows(page, "Names and aliases")).toHaveText([
      /^SAMPLE, Johnathan Quincy\s*Primary name$/,
      /^SAMPLE, John Q\.\s*Alias \(a\.k\.a\.\)$/,
      /^EXAMPLOV, Ivan\s*Former name \(f\.k\.a\.\)$/,
      /^SAMPLE-SMITH, Johnathan\s*New name \(n\.k\.a\.\)$/,
    ]);
    const docs = rows(page, "Identity documents and numbers");
    await expect(docs).toHaveCount(2);
    await expect(docs.first()).toHaveText(
      /Passport\s*A1234567\s*Lebanon\s*January 2, 2010\s*January 1, 2020/,
    );
    await expect(section(page, "Address")).toContainText("48 Example Avenue, Tehran, Iran");
    const details = section(page, "Personal details");
    await expect(details).toContainText("Birth date15 Mar 1980");
    await expect(details).toContainText("Place of birthBeirut, Lebanon");
    await expect(section(page, "Remarks")).toHaveText(/Fictional entity for tests\./);
  });

  test("sections without data are left out", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1009/");
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      "Names and aliases",
      "Address",
      "History",
    ]);
  });

  test("weak aliases and scripts get their own columns, in words", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1006/");
    await expect(section(page, "Names and aliases")).toContainText("marks some aliases as weak");
    await expect(rows(page, "Names and aliases").filter({ hasText: "NEB" })).toHaveText(
      /^NEB\s*Alias \(a\.k\.a\.\)\s*Weak$/,
    );
    await page.goto("entity/ofac-sdn/1005/");
    const names = rows(page, "Names and aliases");
    await expect(names.filter({ hasText: "ОБРАЗЦОВ" })).toContainText("Cyrillic");
    await expect(names.filter({ hasText: "奥布拉兹佐夫" })).toContainText("Chinese (simplified)");
  });

  test("sanctions notes are kept apart from the details, and websites are not links", async ({
    page,
  }) => {
    await page.goto("entity/ofac-sdn/1002/");
    await expect(section(page, "Organization details")).toContainText(
      "Websitewww.example-trading.test",
    );
    await expect(section(page, "Organization details").getByRole("link")).toHaveCount(0);
    await expect(section(page, "Sanctions notes")).toContainText("Secondary sanctions risk");
    await expect(section(page, "Organization details")).not.toContainText("Secondary");
  });

  test("related entries link to their pages; off-list ones are plain text", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1007/");
    const related = rows(page, "Related entries");
    await expect(related).toHaveText([
      /^Family member of\s*SAMPLE, Johnathan Quincy$/,
      /^Associate Of\s*OFF-LIST EXAMPLE PERSON \(not on this list\)$/,
    ]);
    await expect(related.nth(1).getByRole("link")).toHaveCount(0);
    await related.first().getByRole("link").click();
    await expect(page).toHaveURL(/\/entity\/ofac-sdn\/1001\/$/);
    // The other side: 1001's own record does not name 1007, but its page does.
    await expect(rows(page, "Entries that name this one")).toHaveText([
      /^EXAMPLE TRADING COMPANY LLC\s*Associate Of$/,
      /^TEMPORA, Marcus\s*Family member of$/,
    ]);
  });

  test("a long list of entries that name this one is listed in full", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1006/");
    const named = rows(page, "Entries that name this one");
    await expect(named).toHaveCount(60);
    await expect(named.first()).toHaveText(/^CRESTLINE FLEET 01 LIMITED\s*Owned or Controlled By$/);
    await named.last().getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("CRESTLINE FLEET 60 LIMITED");
  });

  test("history links each recorded change to its page", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1001/");
    const history = section(page, "History");
    await expect(history.getByRole("listitem")).toHaveText([
      "December 4, 2026: Changed: names and aliases, addresses",
    ]);
    await history.getByRole("link", { name: "December 4, 2026" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Changes on December 4, 2026");
    // Entries never in a change log have no History section.
    await page.goto("entity/ofac-sdn/1003/");
    await expect(page.getByRole("heading", { name: "History" })).toHaveCount(0);
  });

  test("Search for similar names opens the search with the name in the fragment", async ({
    page,
  }) => {
    await page.goto("entity/ofac-sdn/1003/");
    await page.getByRole("link", { name: "Search for similar names" }).click();
    await expect(page).toHaveURL(/\/SDN_Search\/#q=SEA\+EXAMPLE$/);
    await expect(page.locator("#results-heading")).toContainText("for “SEA EXAMPLE”");
  });

  test("prints the entry with its addresses, without site controls", async ({ page }) => {
    await page.goto("entity/ofac-sdn/1001/");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    await expect(page.getByRole("group", { name: "Color theme" })).toBeHidden();
    await expect(page.getByRole("link", { name: /^Official record on/ })).toBeHidden();
    await expect(page.getByRole("link", { name: "Search for similar names" })).toBeHidden();
    await expect(
      page.getByText(
        "Official record: https://sanctionssearch.ofac.treas.gov/Details.aspx?id=1001",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Printed from https://bwheel.github.io/SDN_Search/entity/ofac-sdn/1001/"),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Names and aliases" })).toBeVisible();
    // Colors print light whatever the theme.
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
      "rgb(255, 255, 255)",
    );
    await page.emulateMedia({ media: "screen" });
    await expect(page.getByText(/^Printed from/)).toBeHidden();
  });

  // Page shapes pages.spec.ts does not reach: vessel and aircraft details,
  // weak aliases and other scripts, and a 60-row relationship table.
  for (const id of ["1003", "1004", "1005", "1006"]) {
    test(`entry ${id} has no axe violations, in both themes`, async ({ page }, info) => {
      await page.goto(`entity/ofac-sdn/${id}/`);
      await expectNoAxeViolations(page);
      const { opposite } = themes(info.project.name);
      await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
        key: THEME_KEY,
        value: opposite,
      });
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", opposite);
      await expectNoAxeViolations(page);
    });
  }
});

test.describe("tombstone", () => {
  test("shows the name, the removal date and the change log, and nothing else", async ({
    page,
  }) => {
    const response = await page.goto("entity/ofac-sdn/1010/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(
      "FORMER EXAMPLE ENTERPRISES S.A. (removed) · Super Sanctions Search",
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.getByRole("main")).toContainText(
      "Removed from the OFAC Specially Designated Nationals (SDN) List on December 4, 2026.",
    );
    await expect(page.getByRole("link", { name: /Official record/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Names and aliases" })).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText(/Program|Listed on|Address/);
    await page.getByRole("link", { name: "changes of December 4, 2026" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Changes on December 4, 2026");
  });
});
