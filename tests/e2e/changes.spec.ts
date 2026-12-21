// Changes pages and the RSS feed against the fixture, whose change log has
// one update (2026-12-04: +1 −1 ~1). pages.spec.ts runs axe on both pages
// in every theme.

import { expect, test } from "@playwright/test";

const BASE = "https://bwheel.github.io/SDN_Search/";

test("the changes page lists each update with its counts", async ({ page }) => {
  await page.goto("changes/");
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Changes" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["2026"]);
  const table = page.getByRole("table", { name: "Changes in 2026" });
  await expect(table.locator("tbody tr")).toHaveText([/^December 4, 2026\s*OFAC SDN\s*1\s*1\s*1$/]);
  await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveAttribute(
    "href",
    "/SDN_Search/changes/feed.xml",
  );
  await table.getByRole("link", { name: "December 4, 2026" }).click();
  await expect(page).toHaveURL(/\/changes\/2026-12-04\/$/);
});

test("an update's page links every entry it names", async ({ page }) => {
  await page.goto("changes/2026-12-04/");
  await expect(page.getByRole("main")).toContainText(
    "1 added, 1 removed, 1 changed. Data as of December 4, 2026, compared with November 27, 2026.",
  );
  const list = (name: string) => page.getByRole("list", { name });
  await expect(list("Added (1)").getByRole("listitem")).toHaveText([
    "NEW EXAMPLE HOLDINGS LIMITED",
  ]);
  await expect(list("Removed (1)").getByRole("listitem")).toHaveText([
    "FORMER EXAMPLE ENTERPRISES S.A.",
  ]);
  await expect(list("Changed (1)").getByRole("listitem")).toHaveText([
    "SAMPLE, Johnathan Quincy: names and aliases, addresses",
  ]);
  // Only one update, so no links to others.
  await expect(page.getByRole("navigation", { name: "Other updates" })).toHaveCount(0);

  await list("Added (1)").getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("NEW EXAMPLE HOLDINGS LIMITED");
  await page.goBack();
  await list("Removed (1)").getByRole("link").click();
  await expect(page.getByRole("main")).toContainText("Removed from the");
  await page.goBack();
  await list("Changed (1)").getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SAMPLE, Johnathan Quincy");
  await page.goBack();
  await page.getByRole("link", { name: "Recent changes" }).first().click();
  await expect(page).toHaveURL(/\/changes\/$/);
});

test("the RSS feed has one item per update, with the names as links", async ({ page, request }) => {
  const res = await request.get("changes/feed.xml");
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-type"]).toMatch(/xml/);
  const xml = await res.text();
  // Well-formed XML, parsed the way a feed reader would.
  await page.goto("about:blank");
  const feed = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    const content = doc.getElementsByTagNameNS(
      "http://purl.org/rss/1.0/modules/content/",
      "encoded",
    )[0];
    return {
      error: doc.querySelector("parsererror")?.textContent ?? null,
      version: doc.documentElement.getAttribute("version"),
      self: doc
        .getElementsByTagNameNS("http://www.w3.org/2005/Atom", "link")[0]
        ?.getAttribute("href"),
      items: [...doc.querySelectorAll("item")].map((item) => ({
        title: item.querySelector("title")?.textContent,
        link: item.querySelector("link")?.textContent,
        pubDate: item.querySelector("pubDate")?.textContent,
      })),
      links: [
        ...new DOMParser()
          .parseFromString(content?.textContent ?? "", "text/html")
          .querySelectorAll("a"),
      ].map((a) => [a.textContent, a.getAttribute("href")]),
    };
  }, xml);
  expect(feed.error).toBeNull();
  expect(feed.version).toBe("2.0");
  expect(feed.self).toBe(`${BASE}changes/feed.xml`);
  expect(feed.items).toEqual([
    {
      title: "OFAC SDN +1 \u22121 ~1 (December 4, 2026)",
      link: `${BASE}changes/2026-12-04/`,
      pubDate: "Fri, 04 Dec 2026 00:00:00 GMT",
    },
  ]);
  expect(feed.links).toEqual([
    ["NEW EXAMPLE HOLDINGS LIMITED", `${BASE}entity/ofac-sdn/1009/`],
    ["FORMER EXAMPLE ENTERPRISES S.A.", `${BASE}entity/ofac-sdn/1010/`],
    ["SAMPLE, Johnathan Quincy", `${BASE}entity/ofac-sdn/1001/`],
  ]);
});
