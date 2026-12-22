// Smoke test of a full build, run by deploy.yml before it deploys (PLAN.md §9)
// and by CI on the fixture. It reads the same snapshot as the build
// ($SSS_DATA_DIR, else data/live, else data/fixture) and picks its entries
// from it, so it holds for any data: search finds a listed entry and opens its
// page; entity, tombstone and change pages are there; every download and the
// search index are served.
//
// The full E2E and axe suite (tests/e2e/) runs in CI against the fixture.

import { expect, type Page, test } from "@playwright/test";
import { adapters, getAdapter } from "../../pipeline/datasets/registry.ts";
import { resolveSnapshotDir } from "../../pipeline/paths.ts";
import {
  listChangeDates,
  readEntities,
  readMeta,
  readTombstones,
} from "../../pipeline/snapshot.ts";
import type { Entity, SourceMeta, Tombstone } from "../../src/lib/schema.ts";
import type { Manifest } from "../../src/search/format.ts";

interface Dataset {
  id: string;
  meta: SourceMeta;
  entities: Entity[];
  tombstones: Tombstone[];
}

const snapshotDir = resolveSnapshotDir();
let datasets: Dataset[] = [];
let changeDates: string[] = [];

test.beforeAll(async () => {
  for (const { id } of adapters) {
    const meta = await readMeta(snapshotDir, id);
    if (!meta) continue;
    const entities = (await readEntities(snapshotDir, id)) ?? [];
    datasets.push({ id, meta, entities, tombstones: await readTombstones(snapshotDir, id) });
  }
  changeDates = await listChangeDates(snapshotDir);
  expect(datasets.length, `no dataset snapshot in ${snapshotDir}`).toBeGreaterThan(0);
});
test.afterAll(() => {
  datasets = [];
});

const entityPath = (e: { id: string }) => {
  const [dataset, ...rest] = e.id.split(":");
  return `entity/${encodeURIComponent(dataset ?? "")}/${encodeURIComponent(rest.join(":"))}/`;
};

/** The first person whose name is plain Latin and has two or more words. */
function searchablePerson(entities: Entity[]): Entity {
  const found =
    entities.find(
      (e) => e.kind === "person" && /^[A-Za-z ,.'-]+$/.test(e.name) && /\s/.test(e.name),
    ) ?? entities[0];
  if (!found) throw new Error("the snapshot has no entities");
  return found;
}

/** First, middle and last entity in id order. */
const sample = (entities: Entity[]) =>
  [...new Set([0, Math.floor(entities.length / 2), entities.length - 1])]
    .map((i) => entities[i])
    .filter((e): e is Entity => e !== undefined);

async function expectH1(page: Page, path: string, h1: string | RegExp) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
  await expect(page.locator("h1")).toHaveText(h1);
}

test("search finds a listed entry and opens its page", async ({ page }) => {
  for (const ds of datasets) {
    const entity = searchablePerson(ds.entities);
    await page.goto("./");
    await expect(page.locator("#search-status")).toHaveAttribute("data-names", "ready", {
      timeout: 30_000,
    });
    const box = page.getByRole("searchbox", { name: /Search names/ });
    await box.fill(entity.name);
    await box.press("Enter");
    await expect(page.locator("#results-heading")).toContainText(`“${entity.name}”`);
    const link = page.locator(`#results-list .result-link[href$="/${entityPath(entity)}"]`);
    await expect(link).toHaveCount(1);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${entityPath(entity)}$`));
    await expect(page.locator("h1")).toHaveText(entity.name);
    await expect(page.locator("main")).toContainText(`Data as of`);
  }
});

test("entity pages are built for the first, middle and last entry", async ({ page }) => {
  for (const ds of datasets) {
    for (const e of sample(ds.entities)) await expectH1(page, entityPath(e), e.name);
  }
});

test("removed entries have a noindex tombstone", async ({ page }) => {
  const tombstones = datasets.flatMap((d) => d.tombstones);
  test.skip(tombstones.length === 0, "no tombstones in this snapshot");
  for (const t of tombstones.slice(0, 3)) {
    await expectH1(page, entityPath(t), t.name);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  }
});

test("changes page, newest change and feed", async ({ page, request }) => {
  await expectH1(page, "changes/", "Recent changes");
  const newest = changeDates[0];
  if (newest) await expectH1(page, `changes/${newest}/`, /^Changes on /);
  const feed = await request.get("changes/feed.xml");
  expect(feed.ok()).toBe(true);
  const xml = await feed.text();
  expect(xml).toContain("<rss");
  if (newest) expect(xml).toContain(`changes/${newest}/`);
});

test("each list's data page serves every download", async ({ page, request }) => {
  for (const ds of datasets) {
    await expectH1(page, `data/${ds.id}/`, getAdapter(ds.id).title);
    await expect(page.locator("main")).toContainText(ds.meta.sha256);
    const hrefs = await page
      .locator(`main a[href*="/data/${ds.id}/"]`)
      .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
    const files = [...new Set(hrefs.filter((h) => /\/[^/]+\.(json|csv)$/.test(h)))];
    expect(files.length, "download links").toBeGreaterThanOrEqual(7);
    for (const href of files) {
      const res = await request.get(href);
      expect(res.status(), href).toBe(200);
      expect((await res.body()).length, href).toBeGreaterThan(0);
    }
  }
});

test("search index, sitemap, robots.txt and 404", async ({ request }) => {
  // Every index file the manifest names is served (PLAN.md §15.6.7).
  const manifestRes = await request.get("search/manifest.json");
  expect(manifestRes.ok()).toBe(true);
  const manifest = (await manifestRes.json()) as Manifest;
  expect(manifest.entityCount).toBe(datasets.reduce((n, d) => n + d.entities.length, 0));
  const indexFiles = [
    ...Object.values(manifest.tier1),
    ...Object.values(manifest.tier2),
    ...Object.values(manifest.translit),
  ];
  for (const f of indexFiles) {
    expect((await request.get(`search/${f.path}`)).status(), f.path).toBe(200);
  }

  const index = await request.get("sitemap-index.xml");
  expect(index.ok()).toBe(true);
  const entities = await request.get("sitemap-entities-0.xml");
  expect(entities.ok()).toBe(true);
  const listed = datasets.reduce((n, d) => n + d.entities.length, 0);
  expect((await entities.text()).match(/<loc>/g)?.length ?? 0).toBe(Math.min(listed, 45_000));

  expect((await request.get("robots.txt")).ok()).toBe(true);
  expect((await request.get("no-such-page/")).status()).toBe(404);
});
