// 404 page, robots.txt, sitemap, manifest, icons and the downloads.

import { expect, test } from "@playwright/test";

const BASE = "https://bwheel.github.io/SDN_Search/";
/** A site path from a root-relative or absolute site URL, for request.get(). */
const sitePath = (href: string) => href.replace(BASE, "").replace(/^\/SDN_Search\//, "");
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] as string);

test("a missing page answers 404 with the not-found page", async ({ page }) => {
  const response = await page.goto("entity/ofac-sdn/does-not-exist/");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  // Served at any depth, so its links and assets must not be relative.
  await page.getByRole("main").getByRole("link", { name: "How to search" }).click();
  await expect(page).toHaveURL(/\/SDN_Search\/help\/$/);
});

// More in search.spec.ts: no request carries the search, with or without JavaScript.
test("the 404 search form opens the search page with the search in the fragment", async ({
  page,
}) => {
  await page.goto("nope/");
  await page.getByLabel("Search the sanctions lists").fill("al-qaida");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/SDN_Search\/#q=al-qaida$/);
});

test("robots.txt allows crawling and names the sitemap", async ({ request }) => {
  const res = await request.get("robots.txt");
  expect(res.ok()).toBe(true);
  const text = await res.text();
  expect(text).toContain("User-agent: *");
  expect(text).toContain(`Sitemap: ${BASE}sitemap-index.xml`);
});

test("the sitemap lists site, change and live entity pages, not the 404 page or tombstones", async ({
  request,
}) => {
  const sitemaps = locs(await (await request.get("sitemap-index.xml")).text());
  expect(sitemaps).toEqual([`${BASE}sitemap-entities-0.xml`, `${BASE}sitemap-pages-0.xml`]);
  const pages = locs(await (await request.get("sitemap-pages-0.xml")).text());
  for (const path of [
    "",
    "about/",
    "help/",
    "privacy/",
    "data/",
    "data/ofac-sdn/",
    "changes/",
    "changes/2026-12-04/",
  ]) {
    expect(pages).toContain(BASE + path);
  }
  expect(pages.filter((u) => u.includes("/entity/"))).toEqual([]);
  const entities = locs(await (await request.get("sitemap-entities-0.xml")).text());
  // 69 live entries; the tombstone (1010) is noindex and left out.
  expect(entities).toHaveLength(69);
  expect(entities).toContain(`${BASE}entity/ofac-sdn/1001/`);
  expect(entities).not.toContain(`${BASE}entity/ofac-sdn/1010/`);
  expect([...pages, ...entities].filter((u) => u.includes("404"))).toEqual([]);
});

test("the web manifest and icons are served", async ({ request }) => {
  const manifest = await (await request.get("manifest.webmanifest")).json();
  expect(manifest.name).toBe("Super Sanctions Search");
  expect(manifest.start_url).toBe("/SDN_Search/");
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await request.get(sitePath(icon.src))).ok(), icon.src).toBe(true);
  }
  for (const file of ["og-image.png", "apple-touch-icon.png", "favicon-32.png", "favicon.svg"]) {
    expect((await request.get(file)).ok(), file).toBe(true);
  }
});

test("every download linked from the dataset page is served", async ({ page, request }) => {
  await page.goto("data/ofac-sdn/");
  const hrefs = await page
    .locator("#downloads ~ .table-scroll a")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs).toHaveLength(8);
  for (const href of hrefs) {
    expect((await request.get(sitePath(href))).ok(), href).toBe(true);
  }
  // CSV: UTF-8 without a byte-order mark, CRLF line endings, as the Data page says.
  const csv = await (await request.get("data/ofac-sdn/names.csv")).body();
  expect([...csv.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
  expect(csv.toString("utf8").split("\r\n")[0]).toMatch(/^entity_id,type,full,/);
});
