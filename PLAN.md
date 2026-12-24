# Sanctions Search — Rewrite Plan

Status: **closed 2026-12-24** (launched 2026-12-22; Phase 0–7 done, §13–§21) · Written 2026-12-20

The rewrite is finished. This file stays as the design record: comments across the code cite its sections.
What was left for later is in §22.

A full rewrite of SDN Search: a free, static, privacy-preserving website to search
sanctions lists, starting with the OFAC SDN list, refreshed automatically every day.

---

## 1. Goals

1. Search the SDN list quickly and easily.
2. Host for free.
3. Refresh the data for free.
4. Use it from the web: search UI, shareable entity pages, downloadable data.

New in this rewrite:

- A new, accessible UI (WCAG 2.2 AA) with light/dark mode.
- A consistent, automated refresh and deploy pipeline.
- A data model and pipeline that can take more datasets later.
- A proper site: what it is, how to use it, where the data comes from.

## 2. Decisions (agreed 2026-12-20)

| Topic | Decision |
|---|---|
| Name | **Sanctions Search** (renamed from "Super Sanctions Search" on 2026-12-24; repo / URL stay `SDN_Search` for now) |
| Access | Web search UI · shareable entity pages · downloadable data (JSON, CSV). No server API. |
| Where search runs | **In the browser.** Queries never leave the device. |
| Matching | **Fuzzy + scored**: tolerant of typos and transliteration, ranked 0–100, with an explanation of each match |
| Searchable fields | Names + aliases (incl. native scripts), ID numbers (exact), addresses/places, remarks |
| Source format | **OFAC Sanctions List Service "Enhanced" XML** |
| v1 datasets | OFAC SDN only; the pipeline uses pluggable dataset adapters |
| Entity pages | **Pre-rendered** static page per entity; indexed by search engines; in the sitemap |
| Delisted entities | **Tombstone page** at the same URL: name, removal date, link to the change log. No other details. |
| Stack | **TypeScript throughout**: Astro site + TypeScript data pipeline (Node LTS, pnpm) |
| Hosting | **GitHub Pages**, deployed with GitHub Actions (`bwheel.github.io/SDN_Search`) |
| Refresh | Daily scheduled job; rebuild and deploy **only if OFAC data changed** |
| Change history | Yes: normalized snapshot committed per change → "Recent changes" pages + RSS feed |
| Repo layout | Rewrite on a branch in this repo; snapshots on a separate orphan **`data`** branch; delete `gh_pages` |
| Search features | Filters (type, program, country) · URL-based search state · match explanation · CSV export + print view |
| Pages | Search, Entity, Changes, About, How to search, Data & downloads, Privacy, 404, plus sitemap, robots.txt, meta/OG tags, favicon |
| Look & feel | Clean civic / reference style: calm, neutral palette, one accent color, high readability |
| Quality | Unit tests · Playwright E2E + axe accessibility checks (both themes) · Biome lint/format · strict TS · data sanity checks |
| Analytics | Privacy-friendly, cookieless (GoatCounter), page paths only; **search queries are never sent** |

Defaults I chose without asking (flag any you disagree with):

- **Tombstone pages are `noindex`** and left out of the sitemap, so delisted people's names drift out of search engines. Live entity pages are indexed.
- **No third-party CDNs** at runtime (Bootstrap CDN goes away). Fonts and scripts are self-hosted, which fits the privacy promise.
- **Entity URL scheme:** `/entity/<dataset>/<source-id>/`, e.g. `/entity/ofac-sdn/7157/`. The dataset prefix keeps IDs unique once more lists are added.
- **Each entity page links to OFAC's official record** with a "verify on the official source" call to action.

## 3. What the source data looks like (measured 2026-12-20)

`https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ENHANCED.XML`

- 111 MB XML, `dataAsOf` 2026-12-18. The `Last-Modified` HTTP header is available, so change detection is cheap.
- 19,635 entities. Types: Individual, Entity, Vessel, Aircraft.
- 67,540 names: primary plus A.K.A., F.K.A. and N.K.A. aliases, with a weak-alias flag (`isLowQuality`). 73,707 name translations, including native scripts (Cyrillic, Arabic, Chinese …).
- 25,284 addresses (structured parts and country), 23,193 identity documents (type, number, issuing country, dates), 9,372 relationships to other entities.
- "Features" (58k): birth date, place of birth, nationality, citizenship, gender, vessel flag/type/call sign/tonnage, aircraft model/MSN/tail number, crypto wallet addresses, SWIFT/BIC, websites, emails, secondary-sanctions notes, etc.
- Per-entity programs, sanctions types, legal authorities, and the date published on the list.
- The old `treasury.gov/ofac/downloads/sdn.csv` URL now just redirects to this service.

## 4. Architecture

```
            ┌──────────── GitHub Actions (free for public repos) ─────────────┐
 OFAC SLS   │  refresh.yml  (daily cron + manual)                             │
 Enhanced ──┼─► fetch (If-Modified-Since / sha256) ─ unchanged? ─► stop        │
 XML        │      │ changed                                                   │
            │      ▼                                                          │
            │   parse (streaming) → normalize → validate (zod) → sanity checks │
            │      │                                                          │
            │      ▼                                                          │
            │   diff vs previous snapshot → commit to `data` branch            │
            │      │                                                          │
            │      ▼  (calls reusable workflow)                               │
            │  deploy.yml  (also on push to master, manual)                   │
            │   checkout master + data → build search index + exports         │
            │   → astro build (~20k pages) → smoke test → deploy-pages        │
            └─────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
                    GitHub Pages (static, gzip/CDN)
                                   │
  Browser: Astro pages (no JS needed) + search island → Web Worker loads index
           → fuzzy candidates → rescoring → results, filters, explanation
```

Key points:

- **Two branches:** `master` holds code; `data` (orphan) holds normalized snapshots and change logs. Builds combine the two.
- **Gotcha handled:** pushes made with `GITHUB_TOKEN` don't trigger other workflows, and the `data` branch has no workflow files. So `refresh.yml` calls `deploy.yml` directly as a reusable workflow (`workflow_call`).
- **Gotcha handled:** GitHub disables scheduled workflows after 60 days without repo activity. `refresh.yml` commits the date of every successful check to `data`, which keeps the repo active (§21).

## 5. Data model and pipeline

### 5.1 Dataset adapter interface

Each dataset is one module in `pipeline/datasets/<id>/` implementing:

```ts
interface DatasetAdapter {
  id: string;                 // "ofac-sdn"
  title: string;              // "OFAC Specially Designated Nationals (SDN) List"
  publisher: { name: string; url: string };
  license: { name: string; url: string; attribution?: string };
  sourceUrl: string;
  officialRecordUrl(sourceId: string): string;   // link to the publisher's own page
  checkForUpdate(prev: SourceMeta | null): Promise<UpdateCheck>; // HEAD / conditional GET
  fetch(): Promise<RawSource>;                   // stream to a temp file
  parse(raw: RawSource): AsyncIterable<Entity>;  // streaming
}
```

A registry file lists the enabled adapters. Everything downstream (diffing, exports, index, pages, filters) loops over datasets and never hard-codes OFAC.

### 5.2 Common entity schema (`src/lib/schema.ts`, zod; shared by pipeline and site)

```ts
Entity {
  id: "ofac-sdn:7157"          // dataset:sourceId — globally unique
  dataset: "ofac-sdn"
  sourceId: "7157"
  kind: "person" | "organization" | "vessel" | "aircraft"
  name: string                  // primary display name
  names: { full, parts?, type: "primary"|"aka"|"fka"|"nka", weak: boolean, script?: string, lang?: string }[]
  programs: string[]            // e.g. ["SDNTK", "IRAN-EO13902"]
  sanctionTypes: string[]
  legalAuthorities: string[]
  listedOn?: string             // ISO date
  countries: string[]           // ISO codes from addresses, nationality, citizenship, flags (for filtering)
  addresses: { full, street?, city?, region?, postalCode?, country? }[]
  identifiers: { type, number, numberNormalized, country?, issued?, expires?, note? }[]
  facts: { type, value, date?: {from, to, approximate} }[]   // birth date, gender, vessel flag, wallet, …
  relationships: { type, targetId, targetName }[]
  remarks?: string
}
```

Countries are normalized to ISO 3166 codes with display names, which gives clean filters across datasets.

### 5.3 `data` branch layout

```
datasets/ofac-sdn/
  meta.json            # dataAsOf, sourceUrl, lastModified, sha256, entityCount, fetchedAt, lastChecked
  entities.ndjson      # one entity per line, sorted by sourceId, stable key order → readable git diffs
  tombstones.json      # removed entities: id, name, removedOn
changes/
  2026-12-18.json      # per refresh: per dataset → added[], removed[], modified[{id, fields[]}]
```

The raw 111 MB XML is **not** committed. Its sha256 and `Last-Modified` are recorded so any snapshot can be traced to its source.

### 5.4 Refresh steps

1. **Check:** `HEAD` (or conditional `GET` with `If-Modified-Since`). If unchanged, record `lastChecked` and stop.
2. **Fetch:** stream to disk. If the sha256 matches the previous one, record `lastChecked` and the new timestamp and stop.
3. **Parse:** streaming SAX parser (`saxes`) to keep memory flat on 111 MB. Resolve `referenceValues`, map feature types to `facts` and `identifiers`.
4. **Validate:** every entity passes the zod schema; any parse or validation error fails the job.
5. **Sanity checks** (block deploy on failure):
   - entity count changes by more than 3 % in one refresh (threshold configurable);
   - `dataAsOf` is older than the previous one;
   - required fields are missing on more than N entities;
   - more than X % of entities change in one refresh.

   Override with a manual `workflow_dispatch` input `force: true`.
6. **Diff:** compare with the previous `entities.ndjson`. Write `changes/<dataAsOf>.json` and update `tombstones.json`. Entities re-added later lose their tombstone.
7. **Commit** to `data` as `github-actions[bot]` with message `ofac-sdn: data as of 2026-12-18 (+12 −3 ~41)`.
8. **Deploy** by calling `deploy.yml`.
9. **On failure:** open or update a GitHub issue labelled `refresh-failure` with the log excerpt. Close it automatically on the next success.

### 5.5 Build-time artifacts (generated in `deploy.yml`, not committed)

- **Search index files** (see §6).
- **Downloads**, per dataset:
  - `entities.json` (full nested entities);
  - CSVs: `entities.csv`, `names.csv`, `addresses.csv`, `identifiers.csv`, `facts.csv`, `relationships.csv`;
  - `meta.json`;
  - a field reference rendered on the Data page.

  GitHub Pages serves these gzip-compressed.

## 6. Search design

- **Runs in a Web Worker** so typing never stutters. The worker loads prebuilt index files; the browser never builds an index.
- **Normalization** (shared by the build and the browser):
  - Unicode NFKC, case-fold, strip diacritics, turn punctuation into spaces, collapse whitespace.
  - Also store an ASCII transliteration of non-Latin names, so `Путин` and `putin` both work.
  - **Punctuation can never cause errors**, unlike today's FTS5 syntax errors (`al-qaida`, `O'Brien`).
- **Candidate retrieval:** MiniSearch, prebuilt and serialized as JSON, with prefix and fuzzy (edit distance) matching over name tokens.
- **Rescoring to 0–100:**
  - Best match across all of an entity's names, using a blend of Jaro-Winkler on the full normalized string and a token-set ratio, so word order doesn't matter (`Putin Vladimir` = `Vladimir Putin`).
  - Weak aliases get a penalty.
  - Field priority: name > identifier > address > remarks.
- **Identifiers:** a separate exact lookup on numbers with spaces and dashes removed (passport, IMO, MSN, wallet, SWIFT …). An ID hit scores 100 and is labelled as such.
- **Tiered loading to keep the first search fast:**
  1. Tier 1, loaded on page load: names index plus a compact result summary store (name, kind, programs, countries, listedOn).
  2. Tier 2, loaded in the background right after: identifiers, addresses, remarks.

  The UI says "searching names; addresses & remarks loading…" until tier 2 is ready.
- **Size budget:** at most about 3 MB compressed for tier 1, measured in Phase 0. If it goes over, fall back to n-gram-only candidate retrieval or shard by first letter.
- **Default threshold:** score ≥ 80, adjustable in the filters. The final value will be tuned against a golden test set.
- **Match explanation** on each result:
  - which name, ID, address or remarks text matched, with the matching parts highlighted;
  - the alias type (A.K.A., weak alias …);
  - the score with a plain-language label (Strong / Possible / Weak).
- **Golden test set:** about 100 query → expected-entity pairs covering transliterations, typos, word order, native script, IDs, and punctuation. It runs in CI and gates scoring changes.

## 7. The site

### 7.1 Routes

| Route | Content |
|---|---|
| `/` | Search: a one-line description, the search box, filters, results, "Data as of …", short "how it works" notes |
| `/#q=…&kind=…&program=…&country=…&min=…` | Same page; the URL **fragment** holds the full search state (bookmarkable, back button works). A fragment is never sent to the server, so searches stay on the device even when a link is reloaded or shared (decision of 2026-12-21, §16.5.1; was `/?q=…`). Old `/?q=…` links are moved into the fragment on load. |
| `/entity/ofac-sdn/<id>/` | Entity page (no JS needed). Tombstone if delisted. |
| `/changes/` | Recent updates: date, +/−/~ counts per dataset; one page, a table per year (§18) |
| `/changes/<date>/` | Details of one update, with links to entities and tombstones; indexed and in the sitemap (§18) |
| `/changes/feed.xml` | RSS feed of updates |
| `/data/` and `/data/<dataset>/` | Downloads, field reference, source, license, update schedule |
| `/help/` | How to search: matching, scores, filters, examples, limitations |
| `/about/` | What this is, who made it, data sources, update process, **disclaimer** (not affiliated with OFAC or the US Treasury; not legal advice; always verify on the official source) |
| `/privacy/` | Searches run locally and are never sent anywhere; what the analytics counts (page views by path only) |
| `/404.html` | Friendly not-found page with a search box |
| `/robots.txt`, `/sitemap-index.xml` | Sitemap is chunked: site pages + live entity pages; tombstones excluded |
| (all pages) | Canonical URL, Open Graph/Twitter meta, generated OG image, favicon set, `theme-color`, basic web manifest (not a PWA) |

### 7.2 Entity page

- **Header:** name, kind badge, dataset, programs, listed date, and an "Official record" link.
- **Sections** (each shown only when it has data):
  - Names & aliases, as a table: type, weak flag, script;
  - Identity documents;
  - Addresses;
  - Personal details / vessel / aircraft facts;
  - Related entities, as internal links (plain text when not on the list);
  - Entries that name this one: the reverse direction, worked out at build time (§18);
  - Sanctions notes (secondary sanctions risk, directive dates and similar facts);
  - Remarks;
  - History: this entry's changes from the change logs (§18).

  Websites and email addresses are plain text, never links (§18).
- **Footer:** "Data as of …" and the standard disclaimer.
- **Print stylesheet** so a page prints cleanly for records.

### 7.3 Layout and design system

- **Header:** site name, nav (Search · Changes · Data · How to search · About), theme toggle.
- **Footer:** data freshness, short disclaimer, Privacy, source on GitHub.
- **Clean civic style:**
  - Neutral grays, one accent color, generous line height, max-width text column.
  - Self-hosted variable font, or a system font stack.
  - No Bootstrap. Design tokens are CSS custom properties, with Astro-scoped CSS on top.
- **Theme:**
  - Three states: system, light and dark, defaulting to `prefers-color-scheme`.
  - The choice is saved in `localStorage`.
  - A tiny inline script sets `data-theme` before first paint, so there's no flash of the wrong theme.
- **Accessibility (WCAG 2.2 AA):**
  - **Page structure:** semantic landmarks, a skip link, a logical heading order, labelled form controls.
  - **Keyboard and focus:** visible focus rings, everything usable by keyboard (`/` focuses search, arrow keys move through results), touch targets ≥ 24×24 px.
  - **Visual:** AA contrast verified in both themes, `prefers-reduced-motion` respected, no information conveyed by color alone (score labels are text).
  - **Screen readers:** an `aria-live` region announces "N results for …".
  - **Without JavaScript:** all content pages work; the search page shows a notice pointing to the downloads.

### 7.4 Analytics

GoatCounter (free for non-commercial use; you create the account). It's configured to send **pathname only**: the query string is stripped. Built in Phase 7 as a small inline beacon rather than GoatCounter's `count.js`, and off until `site.goatcounter` is set (§20.1). Searches live in the URL fragment (§7.1), which is never sent to any server, so they are never recorded. It loads after page load, and the site degrades cleanly if it's blocked.

## 8. Repo layout and tooling

```
.github/workflows/  ci.yml  refresh.yml  deploy.yml
pipeline/
  datasets/registry.ts
  datasets/ofac-sdn/{adapter.ts, parse.ts, mappings.ts, fixtures/}
  refresh.ts  diff.ts  sanity.ts  exports.ts  build-index.ts
src/                     # Astro site
  lib/{schema.ts, normalize.ts, score.ts, countries.ts}   # shared by pipeline + site
  search/{worker.ts, client.ts}
  components/  layouts/  pages/  styles/
tests/{unit/, e2e/, golden/}
public/   (favicons, app icons, OG image; robots.txt is generated by src/pages/robots.txt.ts)
docs/     (README screenshot)
PLAN.md  README.md  CONTRIBUTING.md (how to add a dataset)
plans/    (follow-up plans after launch)
```

- **Runtime and packages:** Node (current LTS, pinned in `.nvmrc` and `engines`), pnpm, TypeScript `strict`, Astro, MiniSearch, zod, saxes, `@astrojs/sitemap`, `@astrojs/rss`.
- **Lint and format:** Biome.
- **Tests:** Vitest for unit tests, Playwright with `@axe-core/playwright` for E2E and accessibility.
- **Local development:**
  - `pnpm data:fixture` uses a small committed fixture for fast development.
  - `pnpm data:refresh` fetches live OFAC data into a local `data/` folder (gitignored) or a worktree of the `data` branch.
  - `pnpm dev` / `pnpm build` / `pnpm test` / `pnpm test:e2e` / `pnpm check`.
- Python, `uv`, `bin/`, the committed `sql-wasm.*` files, and the 4.9 MB `demo.gif` are all removed. A new screenshot goes in the README.

## 9. Workflows

| Workflow | Triggers | Does | Permissions |
|---|---|---|---|
| `ci.yml` | PRs, push to `master` | Biome, typecheck, unit + golden tests, build **with fixture data**, Playwright + axe (light & dark) | `contents: read` |
| `refresh.yml` | `schedule` daily (~23:00 UTC, after the US business day), `workflow_dispatch` (`force` input) | §5.4; failure issue; calls `deploy.yml` after every successful check (§21) | `contents: write`, `issues: write` (+ deploy's) |
| `deploy.yml` | push to `master`, `workflow_call`, `workflow_dispatch` | Checkout `master` + `data`, build full site, smoke E2E against the build, `upload-pages-artifact` → `deploy-pages` | `pages: write`, `id-token: write` |

All workflows deploying to Pages share the concurrency group `pages`, so only one deploy runs at a time. Actions are pinned to current major versions, and Dependabot is enabled for npm and Actions.

## 10. Testing strategy

- **Unit tests:**
  - normalization, scoring and transliteration;
  - XML parser against small hand-made fixtures (one per entity kind, plus edge cases: native script, weak alias, date ranges, missing fields);
  - diffing, sanity checks, CSV/JSON exports, country mapping.
- **Golden search tests:** §6; they fail CI if recall or precision regresses.
- **E2E (Playwright):**
  - search → result → entity page;
  - filters and URL state, back button;
  - CSV export contents;
  - tombstone page;
  - theme toggle persists, with no flash of the wrong theme;
  - 404 page;
  - works without JS on content pages.
- **Accessibility:** axe on every route template in both themes; keyboard-only run through the main flow.
- **Data:** sanity checks on every refresh (§5.4).

## 11. Phases

Each phase ends with a PR into the `rewrite` branch. `rewrite` merges to `master` at launch.

- [x] **Phase 0: groundwork and spike**
  - Create the `rewrite` branch. Scaffold Astro + TypeScript + pnpm + Biome + Vitest + Playwright. Set up the CI skeleton.
  - Spike: parse the real Enhanced XML and build a prototype name index. **Measure** index size, worker load time, query latency, and full Astro build time and memory for ~20k pages.
  - **Decision gate:** confirm the tiered-index budget and that builds stay under ~10 minutes.
- [x] **Phase 1: data pipeline**
  - Adapter interface and registry, OFAC SDN adapter (streaming parse), schema + zod.
  - Diff, tombstones, sanity checks, exports, fixtures, unit tests.
- [x] **Phase 2: search engine**
  - Normalization, index builder (tiers), worker, scorer, ID lookup, golden test set, threshold tuning.
- [x] **Phase 3: site shell and design system**
  - Tokens, light/dark themes, layout, header/footer, theme toggle.
  - About, How to search, Privacy, Data pages; 404; meta/OG; robots.txt; sitemap.
- [x] **Phase 4: search UI**
  - Search box, results, match explanation and highlighting, filters, URL state, loading and empty states, live region, keyboard shortcuts.
  - CSV export of results, print stylesheet.
- [x] **Phase 5: entity and change pages**
  - Entity pages, related-entity links, official-record links, tombstones (`noindex`).
  - Changes index, per-date pages, RSS feed.
- [x] **Phase 6: automation**
  - Create the orphan `data` branch with the first snapshot.
  - `refresh.yml` (heartbeat, failure issue), `deploy.yml` (reusable), Dependabot.
  - Switch the Pages source to "GitHub Actions" and clear the leftover `gh_pages` `/docs` setting.
- [x] **Phase 7: launch**
  - Full E2E + axe pass, Lighthouse check (performance, accessibility, SEO).
  - Merge `rewrite` → `master`, first production deploy, verify the live site.
  - Delete the `gh_pages` branch and remove the old Python/static code.
  - New README (with screenshot), CONTRIBUTING (adding a dataset).
  - Add GoatCounter once you've created the account (deferred, §22).

The live site stays on its September 2025 data until Phase 7. Optionally, a quick interim fix can deploy fresh data with the old app, using a corrected workflow, before the rewrite starts.

## 12. Risks and open items

| Risk / item | Mitigation |
|---|---|
| Search index too large for a fast first search | Tiered loading; measured in Phase 0 with a fallback design |
| Astro build time or memory with ~20k pages (and growing with datasets) | Measured in Phase 0. Fallbacks: raise the Node heap, render entity pages in a custom loop, or move entity rendering into the pipeline. |
| OFAC changes its URL or XML format | zod validation + sanity checks block bad deploys; a failure issue alerts you; the last good site stays live |
| Scheduled job auto-disabled after 60 days of inactivity | Daily commit of the check date to `data` (§21) |
| GitHub Pages limits (1 GB site, ~100 GB/month bandwidth, soft) | Well within limits now; monitor as datasets are added |
| Being mistaken for an official or affiliated source | Disclaimer on About and in the footer; "verify on the official source" link on every entity; no government branding |
| Delisted people staying in search engines | Tombstones carry no details, are `noindex`, and are excluded from the sitemap |
| Next dataset (UN, UK, EU, OFAC Consolidated …) | Out of scope for v1; CONTRIBUTING documents the adapter process. Each source's license or terms is checked before it is added. |
| Custom domain / repo rename to match the new name | A better URL is the next project (§22); possible without code changes (base path is configurable) |

## 13. Phase 0 results (measured 2026-12-20)

**Decision gate: pass on both counts. No fallback needed.**

- **Index budget:** tier 1 is **2.09 MB gzipped**, against the ~3 MB budget.
- **Build time:** the ~20k-page Astro build takes **about 8.5 s** with about 610 MB peak memory, against the ~10-minute limit.

The tiered design in §6 stands as written.

**Setup:**

- **Data:** `SDN_ENHANCED.XML`, 111,283,635 bytes, `dataAsOf` 2026-12-18.
- **Machine:** AMD Ryzen 5 5600X running Node 26.15.1, Astro 7.5.2, MiniSearch 7.2.0, and headless Chromium 161 (Playwright 1.66.1).
- **Runner approximation:** builds were pinned to 4 cores with `taskset` to approximate a GitHub-hosted runner (4 vCPU, 16 GB).
- **Code:** the spike code is in `spike/` (see `spike/README.md` to reproduce it). Its inputs and outputs are in the gitignored `data/` folder.

### 13.1 Source data: corrected counts

Parsing with saxes takes 1.2 s, with a peak of 116 MB.

Entities (19,635), addresses, identity documents, features and relationships match §3 exactly. Two name counts in §3 were too high:

| What | §3 said | Actual | Why §3 was off |
|---|---|---|---|
| Names | 67,540 | **44,347** | Included the 23,193 `<name>` elements inside `<identityDocument>` |
| Name translations | 73,707 | **50,412** | Included 23,295 address translations |

Of the name translations, 5,856 are in a non-Latin script.

For Phase 1: the parser must track the element path, because `<name>` also appears inside `<identityDocument>`.

### 13.2 Tier-1 index size

| File | Contents | Raw | gzip -6 | Brotli 11 |
|---|---|---|---|---|
| `names-index.json` | MiniSearch: 50,047 name docs, 45,020 terms; includes 5,855 ASCII transliterations (`any-ascii`) | 4.21 MB | 1.16 MB | 0.70 MB |
| `summary.json` | 19,635 entity summaries (name, kind, programs, countries, listedOn) and a display-name table per name | 3.43 MB | 0.93 MB | 0.61 MB |
| **Tier 1 total** | | **7.63 MB** | **2.09 MB** | 1.31 MB |
| Tier 2 total | `ids.json` (exact ID lookup, 25,996 keys) and `places-index.json` (22,566 address and remarks docs) | 3.34 MB | 0.99 MB | 0.60 MB |

Notes on the sizes:

- gzip -9 is under 1 % smaller than -6, so GitHub Pages' compression level makes no difference.
- Brotli would save a further 37 %, if it is ever served.

### 13.3 Loading tier 1 in a Web Worker

The index files are served gzip-encoded, as GitHub Pages serves them.

| Profile | Download | Parse summary | `MiniSearch.loadJSON` | Ready to search |
|---|---|---|---|---|
| Desktop, in a worker, localhost | 72 ms | 13 ms | 194 ms | **0.28 s** |
| Mobile proxy, main thread (Slow 4G: 1.6 Mbps, 150 ms RTT; 4× CPU slowdown) | 10.8 s | 49 ms | 716 ms | **11.5 s** |

Tier 2, loaded afterwards in the background:

- **Desktop:** 18 ms to download, 51 ms to load.
- **Mobile proxy:** 5.1 s to download, 242 ms to load.

Chromium's DevTools network and CPU throttling does not reach dedicated workers: the throttled worker runs matched the desktop numbers. The mobile row therefore runs the same code on the main thread as a proxy.

Download is bound by the network. By arithmetic, 2.09 MB takes about:

- 10.5 s on Slow 4G;
- 1.7 s at 10 Mbps;
- 0.35 s at 50 Mbps.

### 13.4 Query latency

**Method:**

- **Query set:** 22 queries covering word order, typos, Cyrillic, punctuation, and very common prefixes such as `a`, `al` and `co ltd`.
- **Repetitions:** each query ran 15 times after a warm-up.
- **Retrieval:** MiniSearch prefix plus fuzzy matching (edit distance ≤ 2), combined with OR.
- **Rescoring:** a Jaro-Winkler / token-sort pass over the top 300 candidates, grouped by entity.

| Profile | Median | p95 | Worst | First query after load |
|---|---|---|---|---|
| Desktop, in a worker | 1.9 ms | 8.4 ms | 22 ms (`a`: 17,621 candidates) | 7.5 ms |
| Mobile proxy (4× CPU), main thread | 7.9 ms | 31 ms | 84 ms | 28 ms |

Retrieval found the right entity in each of these cases:

- **Word order:** `putin vladimir`.
- **Typos:** `vladmir puttin`.
- **Native script:** `Путин`, `лукашенко`.
- **Punctuation:** `al-qaida` and `o'brien` both ran without errors.

The spike's rescorer is a stand-in, so its ranking says nothing about final quality. Ranking is Phase 2's job, against the golden set.

### 13.5 Astro build of ~20k pages

**Setup:**

- **Pages:** one placeholder page per entity plus an index page.
- **Each entity page:** uses a shared layout and renders every §7.2 section (names, documents, addresses, facts, related-entity links, remarks).
- **Sitemap:** `@astrojs/sitemap` is enabled.

| Run | Pages | Wall time | Peak RSS | Output |
|---|---|---|---|---|
| 4 cores, 7 runs | 19,636 | **8.5 s typical** (7.4–13.6 s) | **~610 MB** (564–615 MB) | 82 MB, 19,638 files |
| All 12 cores | 19,636 | 8.2 s | 624 MB | 82 MB |
| 4 cores, 5× data (to simulate more datasets) | 98,180 | 34 s | 894 MB | 412 MB |

The rest of the pipeline is quick: parsing takes 1.2 s and building the index 0.5 s.

Astro uses little more than one core (122–128 % CPU). Even if a runner core is 3× slower than this machine, the full build stays under a minute, about 70× inside the 10-minute line.

The §12 build fallbacks (a bigger Node heap, a custom render loop, rendering in the pipeline) are not needed.

On output size: 82 MB is far below Pages' 1 GB limit. 5× the data would be 412 MB, so the §12 advice to monitor size as datasets are added still applies.

### 13.6 Findings for later phases

None of these change a decision in §2.

1. **Slow mobile networks.** On Slow 4G the first search waits about 11 s, so the §6 loading state ("searching names…" with progress) matters.
   - If Phase 2 wants more headroom, the easiest saving is the per-name display table in `summary.json` (0.93 MB gzipped). For example, alias display names could move to tier 2.
2. **Performance tests.** DevTools throttling does not apply inside workers, so any automated performance check must run on the main thread or on real devices.
3. **Normalization.** Stripping every combining mark also strips Japanese dakuten (が becomes か). Phase 2 should limit diacritic stripping to the scripts where it is safe, or accept this.
4. **Transliteration.** `any-ascii` (ISC) handles every script in the file at build time.
   - Whether the browser needs it too, to match a native-script query against an entity listed only in Latin, is a Phase 2 call.
   - That needs a size check before it goes into the browser.
5. **Tooling notes from the scaffold:**
   - **TypeScript is pinned to 6.x:** `@astrojs/check` does not support 7.x yet.
   - **Temporary public folder:** Astro's `publicDir` points at `site-public/` until Phase 7 removes the legacy `public/` folder. In Phase 7, move its contents into `public/` and drop the option.
   - **`astro preview` and Playwright:** Astro 7 runs `astro preview` in the background when it detects an AI agent, so the Playwright config passes `--ignore-lock`.
   - **Biome and Markdown:** Biome 2.6 formats Markdown, so `*.md` is excluded to keep PLAN.md and README.md as written.
6. **Not yet measured on a real GitHub runner.** That needs a push. A manual workflow that runs the spike build would confirm the runner estimate in about a minute.

## 14. Phase 1 results (measured 2026-12-20)

**The pipeline is built as §5 describes. No decision in §2 changes.** The differences from the §5 sketches are small and listed in §14.3.

### 14.1 What was built

| Piece | Where |
|---|---|
| Entity schema (zod) and snapshot file schemas | `src/lib/schema.ts` |
| ISO 3166 codes, display names, label → code mapping | `src/lib/countries.ts` |
| Identifier normalization (Phase 2 adds text normalization) | `src/lib/normalize.ts` |
| Download file and column spec, for the exports and the Data page's field reference | `src/lib/downloads.ts` |
| Adapter interface and registry | `pipeline/datasets/{types,registry}.ts` |
| OFAC SDN adapter: HEAD update check, streamed download with sha256, streaming saxes parser, mappings | `pipeline/datasets/ofac-sdn/` |
| Diff, change sets, tombstones · sanity checks · snapshot I/O | `pipeline/{diff,sanity,snapshot}.ts` |
| `pnpm data:refresh` · `pnpm data:fixture` · `pnpm data:export` | `pipeline/{refresh,fixture,exports}.ts` |
| Hand-made fictional fixtures: one per kind, plus native script, weak alias, date ranges, missing fields, and an added and a delisted entity | `pipeline/datasets/ofac-sdn/fixtures/` |
| 151 unit tests | `tests/unit/` |

`spike/parse.ts` was rewritten, not promoted. `spike/` is still there.

**Local folders** (all under the gitignored `data/`):

- `data/live/`: snapshot from `pnpm data:refresh`. In Phase 6 this is a worktree of the `data` branch, or `--out` points at one.
- `data/fixture/`: snapshot from `pnpm data:fixture`.
- `data/raw/<dataset>/`: downloads.
- `data/exports/`: output of `pnpm data:export`.

Fixture and live snapshots are kept apart so a fixture build never overwrites live data, and the next live refresh never diffs against the fixture. The build picks `$SSS_DATA_DIR`, else `data/live/` if it exists, else `data/fixture/` (`pipeline/paths.ts`). CI only ever has the fixture.

**Fixture snapshot:** two versions, 2026-11-27 and 2026-12-04, refreshed in turn. The result is 9 entities, a change log (+1 −1 ~1) and one tombstone, so Phase 5 can test the change and tombstone pages in CI. The output is deterministic.

### 14.2 Real data (live file, `dataAsOf` 2026-12-18)

The live file was byte-identical to the Phase 0 download (same sha256). OFAC had not published since 18 Dec.

**Entities:** 19,635, and **none fail validation**.

| Kind | Count |
|---|---|
| organization | 10,133 |
| person | 7,603 |
| vessel | 1,556 |
| aircraft | 343 |

**Element counts:** the §13.1 figures hold. The parser reads 44,347 names and 50,412 name translations; the `<name>` inside `<identityDocument>` is not counted.

| Source element | Count | Becomes |
|---|---|---|
| Name translations | 50,412 | 50,412 `names` |
| Addresses | 25,284 | 22,078 `addresses` (3,206 have no parts and no country and are dropped) |
| Address translations | 23,295 | 218 addresses keep other-script versions in `translations` |
| Identity documents | 23,193 | `identifiers` |
| Features | 58,308 | 2,852 become `identifiers` (wallets, SWIFT/BIC, call signs, MSN, tail numbers …), the rest `facts` |
| Titles | 1,184 | `facts` ("Title") |
| Relationships | 9,372 | 9,371 (one has no target name and its target is not on the list) |

**Timings** (Ryzen 5 5600X, Node 26.15.0):

| Step | Time |
|---|---|
| HEAD check | 0.6–0.7 s |
| Download (111 MB) | 2.9 s |
| Parse + validate | 3.0 s |
| Diff against a full-size previous snapshot (simulated +50 −1 ~79) | 0.36 s |
| Write | 0.15 s |
| **Whole first refresh** | **7.5 s wall** |
| Later refresh with no change (stops at HEAD) | 0.75 s wall |
| `pnpm data:export` | 0.7 s |

**Memory:** peak RSS 689 MB with Node's default heap. With the heap capped at 160 MB it still completes (about 545 MB RSS), so little of the peak is retained data. Not a problem on a 16 GB runner.

**Sizes:**

| File | Size |
|---|---|
| `entities.ndjson` | 22.2 MiB (2.8 MiB gzipped) |
| `entities.json` | 22.2 MiB |
| `names.csv` | 3.8 MiB |
| `entities.csv` | 3.75 MiB |
| `facts.csv` | 3.7 MiB |
| `addresses.csv` | 2.4 MiB |
| `identifiers.csv` | 1.6 MiB |
| `relationships.csv` | 0.8 MiB |

**Data quirks found:**

- 6 relationships point at entities that are not on the SDN list. Phase 5 must show them as plain text, not links.
- 1,173 entities have no country at all, so the country filter cannot find them.
- OFAC country labels without an ISO code are mapped by name: Kosovo → XK, Netherlands Antilles → AN (neither is ISO 3166-1, kept on purpose), West Bank / Region: Gaza / Palestinian → PS, Curacao → CW, Region: Northern Mali → ML. "undetermined" maps to no country.
- Vessel flags are free text ("St. Kitts & Nevis", "Democratic People's Republic of Korea"), mapped through aliases. False flags ("Mozambique (False)") and former flags do not add a country.
- 341 identity documents have `isValid` false. Their note says "Marked not valid by the source"; OFAC does not define the flag further.

### 14.3 Differences from the §5 sketches

None of these changes a decision in §2.

1. **Adapter interface (§5.1).**
   - `fetch(dir)` takes the folder to download into.
   - `parse()` returns `{ entities, info() }`. `info()` gives `dataAsOf`, element counts and warnings once the entities are read. `dataAsOf` is in the XML, so a bare `AsyncIterable<Entity>` could not carry it.
   - Optional `fixture()` (the committed fixture's versions) and `sanity` (threshold overrides).
2. **Entity schema (§5.2) additions.**
   - `addresses[].translations?`: the address in other scripts (218 OFAC addresses).
   - `facts[].note?`: the source's comment, e.g. "Alt. POB".
   - `names[].script` is an ISO 15924 code (`Latn`, `Cyrl`, `Arab`, `Hans` …).
   - `parts` uses `given`, `middle`, `family`, `maiden`, `patronymic`, `matronymic`, `nickname`.
   - The schema enforces three invariants: `id` is `dataset:sourceId`, `name` is one of the primary names, and `countries` is sorted and unique.
3. **Facts and identifiers.** Fact types are readable English labels ("Birth date", "Vessel flag", "Secondary sanctions risk"). Identity document types are OFAC's own labels ("Passport", "Vessel Registration Identification"). Unknown feature types become facts and are reported as warnings, so a new OFAC feature type never fails a refresh.
4. **`meta.json` (§5.3)** also records `dataset`, `etag`, `bytes` and `kinds` (counts per kind). `dataAsOf` is stored as a date (`2026-12-18`).
5. **Change logs (§5.3)** list names as well as ids (`added: [{id, name}]`), plus `dataAsOf` and `previousDataAsOf`, so Phase 5 needs no join to render them. If a source republishes with the same `dataAsOf`, the second diff is merged into that date's change log.
6. **The first snapshot is a baseline:** no change log, otherwise the first entry would list 19,635 additions. The Changes page (Phase 5) starts empty and needs an empty state.
7. **Sanity thresholds** (`pipeline/sanity.ts`, overridable per adapter):
   - entity count change ≤ 3 %;
   - share of entities changed ≤ 10 %;
   - at most 20 entities missing a "required" field (`programs`, `sanctionTypes`, `listedOn`; none are missing today).

   `--force` overrides them. The fixture build loosens the two percentage checks, because every change to 9 entities is large.
8. **Update check.** HEAD on the API URL returns `Last-Modified` directly. That value (16:32:24) differs from the S3 object's `Last-Modified` on the redirected GET (16:32:27). The HEAD value is stored, so the next HEAD compares like with like. If the bytes match the previous sha256, only `lastModified` in meta.json changes.
9. **Official record link:** `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=<sourceId>`. Checked: the Sanctions List Search uses the same entity ids as the XML.
10. **`pnpm data:export`** is a new script (§8 did not list it). `deploy.yml` (Phase 6) runs it before the build.

### 14.4 Findings for later phases

1. **CSV encoding (Phase 5, Data page).** The CSVs are UTF-8 without a byte-order mark, with CRLF line endings. Excel may garble non-Latin text unless the file is imported as UTF-8. Either say so on the Data page, or add a BOM (which in turn trips up some scripts).
2. **Phase 6 output.** `pnpm data:refresh` prints a JSON summary on stdout with `status` (`unchanged`, `same-content`, `baseline`, `updated`), the diff counts and a ready-made `commitMessage` (`ofac-sdn: data as of … (+N −N ~N)`). `refresh.yml` can use these directly. Validation and sanity failures exit non-zero with the failing entities or checks in the report.
3. **Phase 2 index input.** The index builder should read entities from the snapshot (`readEntities()` in `pipeline/snapshot.ts`), not from the spike's ndjson. Name translations carry `script`, so non-Latin names can be found without re-detecting the script.

## 15. Phase 2 results (measured 2026-12-20)

**The search engine is built as §6 describes, and the default threshold of 80 is confirmed.** No decision in §2 changes. The differences from the §6 sketch are listed in §15.6.

### 15.1 What was built

| Piece | Where |
|---|---|
| Text normalization, punctuation variants, transliteration (build and browser) | `src/lib/normalize.ts` |
| Scorer: word similarity, token-set name score, text score, field caps, labels, highlighting | `src/lib/score.ts` |
| Index file formats and MiniSearch options | `src/search/format.ts` |
| Index builder: tiers, content-hashed files, manifest; `pnpm index:build` | `pipeline/build-index.ts` |
| Search engine: retrieval, rescoring, ID lookup, match explanation (runs in the worker and in Node) | `src/search/engine.ts` |
| Worker, client, loading and the message protocol | `src/search/{worker,client,load,protocol}.ts` |
| Golden set (139 queries), Vitest gate, `pnpm golden` tuning report | `tests/golden/` |
| Browser benchmark, `pnpm bench:search` | `tests/bench/` |
| 60 new unit tests (normalization, scoring, builder, engine on the fixture) | `tests/unit/` |

`spike/normalize.ts`, `spike/build-index.ts` and `spike/bench/` were rewritten, not promoted. `spike/` is still there.

**How a search runs:**

1. The query goes through `normalizeText()`. If it has non-Latin letters, it also gets an ASCII transliteration.
2. **Retrieval:** MiniSearch finds candidate names. Every word may be 1 edit off (4–5 letters) or 2 (6 or more, so a swap like `rosnfet` gets through). Only the last word, which may still be being typed, also matches as a prefix. Transliterated words match whole, or with 1 edit when long.
3. **Rescoring:** the top 300 candidates per field are scored 0–100, keeping the best match per entity (§15.3).
4. **Tier 2**, once loaded: exact identifier lookup (score 100) and address and remarks matches.
5. Results are sorted by score, then field priority, then name, and cut at `minScore`. Each result explains its match: field, text as the source writes it, highlight ranges, alias type, weak flag, and whether it went through transliteration.

`pnpm index:build` writes to `data/index/`. CI now runs it on the fixture after `pnpm data:fixture`.

### 15.2 Index sizes (live data, `dataAsOf` 2026-12-18)

| File | Tier | Contents | Raw | gzip -6 |
|---|---|---|---|---|
| `summary.<hash>.json` | 1 | 19,635 entity rows, 49,925 name rows (display name, alias type, weak flag, transliteration), 6,060 word frequencies | 3.84 MB | 1.04 MB |
| `names.<hash>.json` | 1 | MiniSearch over the names: 58,366 terms, including transliterations of 4,719 non-Latin names, punctuation variants and joined particles | 4.80 MB | 1.29 MB |
| **Tier 1 total** | | | **8.64 MB** | **2.33 MB** |
| `ids.<hash>.json` | 2 | 28,086 identifier keys (IMO numbers also by bare digits), with type and number | 1.15 MB | 0.38 MB |
| `places.<hash>.json` | 2 | 22,566 address and remarks rows with their text, and a MiniSearch index | 4.12 MB | 1.16 MB |
| **Tier 2 total** | | | **5.27 MB** | **1.54 MB** |
| `translit-alphabetic.<hash>.json` | on demand | Transliteration tables: Latin extensions, Greek, Cyrillic, Armenian, Hebrew, Arabic, Georgian | 0.02 MB | 5 KB |
| `translit-cjk.<hash>.json` | on demand | Transliteration tables: Han, Hangul, kana | 0.22 MB | 73 KB |
| Worker bundle (Vite) | | MiniSearch, engine, normalization, scoring | 31 KB | 11 KB |

Tier 1 is **2.33 MB gzipped**, inside the ~3 MB budget. That is 0.24 MB more than the spike, from three additions:

- joined particles (`al qaida` → `alqaida`); joining every pair of adjacent words instead would have cost 0.53 MB (2.86 MB in all);
- stored transliterations;
- the word-frequency table.

Tier 2 grew from 0.99 to 1.54 MB because it now carries the address and remarks text for the match explanation. Alias display names stay in tier 1; there was no need to move them.

**Build:** `pnpm index:build` takes 2.3 s for the live data (2.5 s wall clock) (read 0.17 s, build 1.6 s, write 0.56 s), with peak RSS about 490 MB.

### 15.3 Scoring

**Word similarity** (0–1) is computed per pair of words:

- the mean of Jaro-Winkler and an edit-distance ratio (Levenshtein with adjacent swaps);
- below 0.6, the words count as unrelated;
- **consonant skeletons:** two words count as 0.92 alike if they differ only in vowels and look-alike consonants, for transliteration variants. `hizballah` and `hezbolah` → `h*zb*l*h`; `mohammed` and `muhammad` → `m*h*m*d`. Vowel positions are kept, so `bashar` (`b*sh*r`) and `bushra` (`b*shr*`) stay apart;
- **prefix credit** for the last word of a Latin query only (`vlad` → `vladimir`).

**Name similarity:**

- **Token-set score:** for each query word, its best match in the name; for each name word, its best match in the query. Each side is IDF-weighted, with similarities raised to the power 1.5 so a half-right word counts for much less than half. The query side counts 80 %, the name side 20 %.
- **Jaro-Winkler lift:** whole-string Jaro-Winkler can lift the token score by 10 % of the gap. More let same-order near-copies through: `GUGNIN, Vladimir Vladimirovich` for Putin's full name.
- **No-spaces comparison:** used when the word counts differ (`alqaida` / `al qaida`).
- **Informativeness:** queries made only of common or short words (`a`, `al`, `co ltd`, `mohammed`) are scaled down to as little as 60 %, so they cannot reach "strong" on their own.

**Fields and penalties:**

- Maximum score per field: name 100, exact identifier 100, address 90, remarks 85. With equal text, the name match ranks first.
- A weak alias loses 10 points; a match through transliteration loses 3.
- Labels: **Strong** ≥ 90, **Possible** 75–89, **Weak** < 75.

The weights were tuned against the golden set itself (below), so they may be fitted to it. Add fresh queries when scoring changes.

### 15.4 Golden set, recall and precision

`tests/golden/queries.ts` holds 139 queries:

- 127 positive queries with 128 expected (query, entity) pairs, in 11 categories: exact, word order, partial names, typos, Latin transliteration variants, native script (Cyrillic, Arabic, Chinese, Japanese, Korean, Georgian, Greek, Armenian), identifiers, punctuation, diacritics, vessels and aircraft, addresses;
- 12 negative queries, which nothing on the list should match.

Some queries have an `accept` list: entities that genuinely match too and do not count against precision. Examples: IRGC branches for `irgc`, Al-Qa'ida branches for `al-qaida`, Putin's relatives listed as PUTINA for `putin`.

Precision is the share of all results at or above the threshold that are expected or accepted.

| Threshold | Recall | Precision | Top-1 | Negatives with a hit |
|---|---|---|---|---|
| 70 | 99.2 % | 55.2 % | 97.6 % | 1/12 |
| 75 | 99.2 % | 83.6 % | 97.6 % | 0/12 |
| **80** | **99.2 %** (127/128) | **95.5 %** (127/133) | **97.6 %** | **0/12** |
| 85 | 93.0 % | 97.5 % | 92.9 % | 0/12 |
| 90 | 86.7 % | 100 % | 86.6 % | 0/12 |

**Default threshold: 80, confirmed.** 85 loses one in fifteen expected matches; 75 lets in 4× as many false positives.

What it still gets wrong:

- **The only miss:** `김정은` (Hangul) for `KIM, Jong Un`, whose names are all in Latin script. Transliteration gives Revised Romanization (`gim jeong eun`), and the list uses McCune-Reischauer.
- **All 6 false positives are short Korean names,** e.g. `KIM, Jung Jong` for `KIM, Jong Un`. One-syllable words make near-misses look close.

The gate (`tests/golden/golden.test.ts`) requires recall ≥ 97 %, precision ≥ 90 % and no negative hits at the default threshold. An expected entity that has since left the list is skipped with a warning, not failed. The gate runs in `pnpm test` whenever a real snapshot is present, and skips on the fixture.

### 15.5 Measured performance (Chromium 161, Ryzen 5 5600X, `pnpm bench:search`, 3 runs, medians)

The index is served gzip-encoded, as GitHub Pages serves it. Each profile runs all 139 golden queries plus 5 broad ones (`a`, `al`, `kim`, `mohammed`, `co ltd`): one warm-up, then 5 timed runs (3 on mobile). Query times include tier 2 (identifiers, addresses, remarks).

| Profile | Names searchable | Everything loaded | Tier 1: download / load | Query median | p95 | Worst |
|---|---|---|---|---|---|---|
| **Desktop, in the worker** (the real path) | **0.38 s** (first result 0.40 s) | 0.56 s | 92 ms / 246 ms | **2.8 ms** | **10.2 ms** | 27 ms |
| Desktop, main thread | 0.35 s | (not measured) | 113 ms / 239 ms | 2.8 ms | 10.3 ms | 34 ms |
| **Mobile proxy, main thread** (Slow 4G: 1.6 Mbps, 150 ms RTT; 4× CPU) | **13.0 s** | ≈ 21.3 s (13.0 + 8.3) | 12.0 s / 0.89 s | **11.3 ms** | **42 ms** | 108 ms |

Notes on the table:

- **Tier 2** loads in 110 ms on a desktop and 0.30 s on the mobile proxy. Its download takes 8.0 s on Slow 4G, after tier 1.
- **First query on mobile** after tier 1 is ready: 52 ms.
- **The slowest queries** are long multi-word names with many common words: the Chinese company name `丹东至诚金属材料有限公司` (25 ms desktop, 107 ms mobile), its English form, and `D.E.S. Defense Engineering Solutions`.

**Against Phase 0 (§13.3–13.4):** the spike ran a simpler Jaro-Winkler / token-sort pass over 22 queries; Phase 2 runs the full scorer, tier 2 included, over 144. The real engine costs about 1 ms more per median query on a desktop. Mobile tier 1 takes 1.5 s longer, because tier 1 is 0.24 MB bigger.

| | Phase 0 spike | Phase 2 |
|---|---|---|
| Desktop names ready (worker) | 0.28 s | 0.38 s |
| Desktop query median / p95 | 1.9 / 8.4 ms | 2.8 / 10.2 ms |
| Mobile names ready | 11.5 s | 13.0 s |
| Mobile query median / p95 / worst | 7.9 / 31 / 84 ms | 11.3 / 42 / 108 ms |

Rescoring was made fast enough in three ways:

- a two-level word-pair cache;
- one similarity matrix per candidate;
- a cheap shared-letter bound that skips Jaro-Winkler and the edit distance for unrelated words.

Together, with the 300-candidate cap, they took the Node p95 over the golden queries from about 130 ms to 21 ms.

### 15.6 Decisions and differences from §6

None of these changes a decision in §2.

1. **Diacritic stripping is limited by script (§13.6.3).** Combining marks are stripped only after letters in Latin, Greek, Cyrillic, Armenian, Hebrew, Arabic, Syriac, Thaana, Georgian or Common script. Japanese dakuten (が ≠ か) and Indic vowel signs are kept. The data has no kana today (its 15 Japanese names are all kanji), so this costs nothing now and is correct for later datasets.
2. **Other folds:**
   - Greek final sigma (ς → σ: the list writes `Χριστοδουλοσ`);
   - Arabic/Persian letter variants (ى ی → ي, ک → ك, ة → ه, alef wasla, tatweel);
   - Arabic-Indic digits;
   - Latin letters that do not decompose (ß ø ł đ ı …);
   - bidi controls and zero-width characters are removed (the Hebrew names carry U+202B/U+202C);
   - apostrophes are dropped, not spaced (`O'Brien` → `obrien`); the index also holds the split and joined forms.
3. **Browser transliteration (§13.6.4): yes, but not the `any-ascii` package.** The build exports `any-ascii`'s tables in two groups, and the worker fetches a group only when a query needs it: 5 KB gzipped for alphabetic scripts, 73 KB for CJK. Latin queries never load either. The whole package would add 219 KB gzipped to every visit. Han, Hangul and kana are transliterated syllable by syllable (`习近平` → `xi jin ping`).
4. **Scripts:** the builder uses each name's ISO 15924 `script` to decide what to transliterate. A transliteration is stored only when it differs from the entity's Latin names.
5. **Identifier lookup:**
   - keys are `normalizeIdentifier()`; IMO numbers are also keyed by their 7 digits;
   - the query is tried whole, and so is each word with a digit in it (`passport A1234567`);
   - keys shorter than 4 characters are not looked up, so `al` can never hit an ID `AL`. That leaves 155 identifiers, mostly 3-digit aircraft construction numbers, findable only by name.
6. **File layout:** §8 lists `search/{worker.ts, client.ts}`. The engine and loading code live beside them (`engine.ts`, `format.ts`, `load.ts`, `protocol.ts`) so Node tests run the same code as the worker.
7. **Index files are content-hashed** (`names.<hash>.json`), and a `manifest.json` names them, so a page never mixes tiers from two deploys.
8. **New scripts:** `pnpm index:build`, `pnpm golden` (tuning report) and `pnpm bench:search`. Vite is now an explicit dev dependency, the same version Astro and Vitest already use.
9. **Golden tests in CI are deferred to Phase 6** (your decision). CI has only the fixture, where they skip. Phase 6's CI job should check out the `data` branch and run `pnpm test` with `SSS_GOLDEN_DATA_DIR` pointing at it.

### 15.7 Findings for later phases

1. **Phase 4: serving the index.**
   - The site build must run `pnpm index:build --out <somewhere served>`, e.g. `dist/search/`, or copy `data/index/` there.
   - The page should embed `manifest.json` at build time and pass it to `new SearchClient({ manifestUrl, manifest })`, which saves a request.
   - Vite bundles the worker from `new URL("./worker.ts", import.meta.url)` in `client.ts`; the bench confirms it.
2. **Phase 4: client behaviour the UI must handle.**
   - `SearchClient.status` reports `names` and `details` as `loading` / `ready` / `error`, for the "searching names; addresses & remarks loading…" message.
   - When `details` becomes ready, re-run the current query.
   - A search overtaken by a newer one rejects with `SupersededError`; ignore it.
   - Each response carries:
     - `total`;
     - `capped`: when true, more than 300 candidates matched, so `total` is a lower bound; say "showing the best matches; refine your search";
     - `searched`: which fields were covered;
     - `missingTranslit`: a transliteration table failed to load.
3. **Phase 4: slow mobile networks.** On Slow 4G the first search waits about 13 s, almost all of it downloading 2.33 MB. The loading state matters.
   - If that is too slow, the next saving is the per-name display table in `summary.json`. Phase 2 kept it in tier 1.
4. **Known limits:**
   - Korean: Revised Romanization vs McCune-Reischauer, and short syllables;
   - Arabic transliteration is consonants only (`any-ascii` reads بشار as `bshr`);
   - kanji are read as Chinese pinyin.

   The UI's help page (Phase 3) should say that native-script search works best when the list itself has the native-script name.
5. **`spike/`** can be deleted once Phase 3 or 4 no longer needs it for reference.

## 16. Phase 3 results (measured 2026-12-21)

**The site shell is built as §7.1 and §7.3 describe.** No decision in §2 changes. One point needs your decision before Phase 4: the `?q=` address and the privacy promise (§16.5, item 1).

### 16.1 What was built

| Piece | Where |
|---|---|
| Design tokens: colors, type, space, layout | `src/styles/tokens.css` |
| Base styles: typography, links, focus, tables, callouts, print basics | `src/styles/global.css` |
| Layout: skip link, header, main, footer | `src/layouts/BaseLayout.astro`, `src/components/{SiteHeader,SiteFooter,Logo}.astro` |
| `<head>`: title, description, canonical, Open Graph / Twitter, icons, `theme-color`, referrer policy, inline theme script | `src/components/Head.astro` |
| Theme switch (system / light / dark) | `src/components/ThemeToggle.astro` |
| Site settings: name, nav, repo URL, refresh schedule, analytics switch | `src/site.config.ts` |
| Build-time dataset info (snapshot meta + downloads meta) | `src/lib/site-data.ts` |
| URL and display helpers | `src/lib/{url,format}.ts` |
| Pages: placeholder home, About, How to search, Privacy, Data & downloads, one Data page per dataset, 404 | `src/pages/` |
| `robots.txt`, `manifest.webmanifest` (endpoints), `sitemap-index.xml` (`@astrojs/sitemap`) | `src/pages/`, `astro.config.mjs` |
| Copies each dataset's downloads into the build at `/data/<dataset>/` | `src/integrations/downloads.ts` |
| Favicon (SVG), PNG icons, Open Graph card, rendered with headless Chromium | `site-public/`, `scripts/render-images.ts`, `scripts/images/og.html` |
| Playwright + axe: 96 tests (48 per theme project) | `tests/e2e/` |
| Contrast unit test for the design tokens | `tests/unit/contrast.test.ts` |
| Page weight report, `pnpm bench:pages` | `tests/bench/page-weight.ts` |

**Design choices within §7.3:**

- **Fonts:** the system font stack. There is nothing to download, and every script the OS has fonts for renders.
- **Accent:** blue, `#0b57a4` light and `#7db4f5` dark. Neutral grays otherwise; notices use a muted amber border.
- **Themes:** each color token is written once as `light-dark(<light>, <dark>)`. `color-scheme` on `<html>` picks the half:
  - no `data-theme`: `light dark`, so the system setting decides (this also works without JavaScript);
  - `data-theme="light"` or `"dark"`: the saved choice.

  A 12-line inline script in `<head>` reads `localStorage` (`sss-theme`) and sets `data-theme` and `theme-color` before `<body>` is parsed, so a saved theme never flashes. Choosing "System" removes the key. The switch is three buttons with `aria-pressed` in a labelled group. It syncs open tabs through the `storage` event, and it is hidden without JavaScript.
- **Header on narrow screens:** the site name and theme switch share the first row; the nav gets the second row. No menu button, so no JavaScript is needed.

**Data pages:**

- `/data/` covers the file formats, the CSV conventions, how to open the CSVs in Excel (Windows: Data › From Text/CSV, File Origin 65001 UTF-8; Mac: File › Import, File origin Unicode (UTF-8)), LibreOffice, Google Sheets and code, plus updates and licenses.
- `/data/ofac-sdn/` has the source, `dataAsOf`, counts per kind, `Last-Modified`, SHA-256, a downloads table with sizes and row counts, and a field reference built from `src/lib/downloads.ts` (the spec the exporter uses).

**How to search** covers:

- the Strong ≥ 90 / Possible 75–89 / Weak < 75 labels and the default threshold of 80;
- field caps and penalties;
- typos, word order, transliteration variants, punctuation and prefixes;
- ID search: whole numbers, punctuation and case ignored, IMO numbers with or without "IMO", IDs under 4 characters not looked up;
- native-script search, which works best when the list has the name in that script, with the three known limits (Korean romanization, consonant-only Arabic, kanji read as Chinese);
- filters and limits.

### 16.2 Measurements

**Page weight** (`pnpm bench:pages`, live data, KiB, raw / gzip -6):

| Page | HTML | CSS | JS | Total |
|---|---|---|---|---|
| `/` (placeholder) | 8.3 / 2.8 | 8.3 / 2.4 | 1.3 / 0.7 | **16.6 / 5.2** |
| `/about/` | 9.9 / 3.5 | 8.3 / 2.4 | 1.3 / 0.7 | **18.2 / 5.9** |
| `/help/` | 18.8 / 5.7 | 8.7 / 2.6 | 1.3 / 0.7 | **27.2 / 8.0** |
| `/privacy/` | 9.3 / 3.3 | 8.3 / 2.4 | 1.3 / 0.7 | **17.7 / 5.7** |
| `/data/` | 14.6 / 4.6 | 8.9 / 2.6 | 1.3 / 0.7 | **22.9 / 6.9** |
| `/data/ofac-sdn/` | 27.8 / 5.3 | 9.2 / 2.7 | 1.3 / 0.7 | **36.1 / 7.6** |
| `/404.html` | 8.7 / 2.9 | 8.8 / 2.6 | 1.3 / 0.7 | **17.0 / 5.3** |

How to read the table:

- **HTML** includes inline `<style>` and `<script>`. **CSS** and **JS** count inline and linked code. **Total** is the HTML plus the files it links, so nothing is counted twice.
- **CSS:** one shared stylesheet, 8.3 KiB raw / 2.4 KiB gzip, cached after the first page. Page-specific styles under 4 KiB are inlined by Astro.
- **JS:** all inline. That is the theme script in `<head>` and the theme switch, about 0.7 KiB gzipped together. No JavaScript files are loaded.
- **Not counted:** images. Icons are 0.4 KB (SVG) and 0.9 KB (32 px PNG); the OG card is 63 KB and only crawlers fetch it.
- **Build:** about 0.8 s for 7 pages. `dist/` is 39 MB, almost all of it the downloads (`entities.json` is 23 MB).

**Accessibility** (axe-core via `@axe-core/playwright`, tags WCAG 2.0/2.1/2.2 A and AA plus best-practice):

| Theme | Routes | Violations | Needs review | Rules passed per page |
|---|---|---|---|---|
| System light | 7 | **0** | 0 | 39–47 |
| System dark | 7 | **0** | 0 | 39–47 |
| Saved dark under system light | 7 | **0** | 0 | 39–47 |
| Saved light under system dark | 7 | **0** | 0 | 39–47 |

**Token contrast** (`tests/unit/contrast.test.ts`, light / dark):

| Pair | Light | Dark |
|---|---|---|
| Text on background | 16.6 | 14.6 |
| Muted text on surface | 6.3 | 7.4 |
| Links on background / surface | 7.2 / 6.6 | 8.3 / 7.6 |
| Button text on accent | 7.2 | 8.6 |
| Control borders on surface (3:1 needed) | 3.5 | 4.4 |
| Focus ring on background (3:1 needed) | 7.2 | 8.3 |

**Tests:**

- Playwright runs 96 tests in about 9 s.
- 44 new unit tests; 255 unit tests pass in total, and the golden tests skip as before.
- The no-flash test was checked against a deliberately broken inline script, and it fails as it should.
- The whole CI sequence was also run locally against the fixture: `data:fixture` → `data:export` → `index:build` → `build` → `test:e2e`. It passes.

### 16.3 Playwright and axe checks (§10 items for this phase)

| §10 item | Test |
|---|---|
| Theme toggle persists, no flash of the wrong theme | `theme.spec.ts`: system default; choice applies, survives reload and navigation, updates `theme-color`; "System" clears it; keyboard; cross-tab sync; bad stored value ignored; `data-theme` already set when `<body>` is parsed |
| 404 page | `site-files.spec.ts`: HTTP 404 at any depth, links absolute, search form submits `?q=` to the home page |
| Works without JS on content pages | `no-js.spec.ts`: every route renders in the system theme, switch hidden, nav works, home points to downloads |
| axe on every route template, both themes | `pages.spec.ts`: each route in the project's system theme and in the opposite saved theme |

Also tested:

- one `h1`, landmarks, meta tags, canonical / `noindex`;
- the current nav item;
- the skip link is the first tab stop and moves focus to main;
- no sideways scroll at 320 px;
- robots.txt, sitemap (pages in, 404 out), manifest and icons;
- every download is served, and the CSV has no BOM and CRLF endings.

**CI:** `ci.yml` now runs `pnpm data:export` before the build, installs Chromium, runs `pnpm test:e2e`, and uploads traces on failure. The whole job passed on PR #9 in 1 min 5 s on a GitHub-hosted runner.

### 16.4 Differences from the plan

None of these changes a decision in §2.

1. **Nav:** no "Changes" link yet. Phase 5 adds it to `nav` in `src/site.config.ts` along with the pages.
2. **OG image:** one site-wide card, rendered once by `scripts/render-images.ts` and committed (63 KB), not generated per page at build time. Per-entity cards would add a renderer dependency and about 20k images for little benefit.
3. **Downloads are served next to the Data page**, at `/data/<dataset>/<file>`.
   - The build needs `pnpm data:export` first. It fails with a clear message if the downloads are missing, or were built from a different snapshot (compared by `dataAsOf` and sha256).
   - Phase 6's `deploy.yml` must run `data:export` before `astro build`.
   - `$SSS_EXPORTS_DIR` overrides `data/exports/`.
4. **Paths in the Astro build.** Vite bundles pipeline modules into `dist/.prerender/`, so `pipeline/paths.ts`'s `import.meta.url` paths point there.
   - `resolveSnapshotDir()` now takes an optional data dir.
   - Site code resolves `data/` from the working directory (the repo root).
5. **`.gitignore`:** `data/` became `/data/`, because the old pattern also ignored `src/pages/data/`.
6. **No-JS notices use a class, not `<noscript>`.** Chromium with scripting disabled (as Playwright does it) parses `<noscript>` as text. The notice has `.no-js-only` instead, hidden by the `.js` class the head script sets. Phase 4's "search needs JavaScript" notice should do the same.
7. **New folders:** `scripts/` (image rendering) and `src/integrations/`. §8 does not list them.
8. **Browser support:** `light-dark()` needs Chrome/Edge 123, Firefox 120 or Safari 17.5 (all 2024). Older browsers show default colors, which are still readable.

### 16.5 Findings for later phases

1. **Decision needed before Phase 4: `?q=` and "queries never leave the device".**
   - §7.1 keeps the search in the query string (`/?q=…`). Typing and `history.replaceState` send nothing.
   - But opening, reloading or sharing such an address sends the search words to GitHub Pages in the request, and GitHub may log it.
   - GoatCounter strips the query, and the referrer policy (`strict-origin-when-cross-origin`, now set explicitly) keeps it from other sites.
   - The Privacy page explains this caveat as things stand.
   - The alternative is a fragment, `/#q=…`. Browsers never send fragments to the server, so the promise would hold without exceptions. The cost: the 404 form and any `?q=` links would need to point at `#q=` instead.
   - **Your call; I have not changed it.**
   - **Decided 2026-12-21: the fragment.** §7.1 is updated; Phase 4 applied it everywhere (§17.1).
2. **robots.txt only works at a domain root.** Crawlers read `bwheel.github.io/robots.txt`, not `/SDN_Search/robots.txt`.
   - It is still built, for a future custom domain (§12).
   - At launch (Phase 7), submit `sitemap-index.xml` in Google Search Console and Bing Webmaster Tools. That needs your accounts.
3. **Phase 4:** the How to search page already describes filters, the minimum score and URL state. Keep it in step with the real UI, and add the keyboard shortcuts (`/` focuses search, arrow keys move through results). The home page placeholder and its callout go away.
4. **Phase 5** (done, §18):
   - add tombstone URLs to the sitemap filter in `astro.config.mjs` (they are `noindex`);
   - pass `noindex` to `BaseLayout`;
   - the 404 page already says removed entries keep a page.
5. **Phase 6:**
   - `deploy.yml` needs `data:export` before the build;
   - the "checked every day at about 23:00 UTC" text (`site.refreshSchedule`) becomes true once `refresh.yml` runs.
6. **Phase 7:**
   - set `site.goatcounter` and check the Privacy wording against GoatCounter's actual behaviour;
   - links to `blob/master/src/lib/schema.ts` and the repo work once `rewrite` is merged;
   - the favicon and icons move with the rest of `site-public/` into `public/`.
7. **`spike/`** is still unused by the site and can go in Phase 4.

## 17. Phase 4 results (measured 2026-12-21)

**The search UI is built as §6 and §7 describe, with the search state in the URL fragment.** No decision in §2 changes. The differences from the plan are small and listed in §17.4.

### 17.1 Searches in the fragment (decision of 2026-12-21)

The search state is `/#q=…&kind=…&program=…&country=…&min=…`, not `/?q=…` (§7.1 is updated). Browsers never send a fragment to the server, so a search never leaves the device, even when its link is reloaded, bookmarked or shared.

Applied everywhere:

- **Search page:** reads and writes only the fragment. Defaults (`min=80`, empty filters) are left out, so a plain search is `#q=putin`.
- **Old `?q=` addresses:** on load, `?q=` and the other search keys move into the fragment with `history.replaceState`; other query parameters stay. A search already in the fragment wins. The old request has of course already reached the server once; nothing new produces one.
- **404 form:** a script sends it to `<base>#q=…`. The input has no `name`, so without JavaScript the form opens the search page (`/SDN_Search/?`) and sends no search.
- **Privacy:** the `?q=` caveat is gone. It now says that searches, including bookmarked and shared ones, are never sent anywhere, and that CSV export and printing happen in the browser too. The analytics paragraph no longer mentions `?`.
- **How to search:** the "kept in the page address" paragraph explains the `#`.
- **Tests:** the Phase 3 test that expected `?q=` now expects `#q=`. New tests check that no request made by the page or its worker carries the search, with and without JavaScript (a mutation check, putting `name="q"` back, fails them).

### 17.2 What was built

| Piece | Where |
|---|---|
| Search page markup, styles and print rules | `src/components/SearchApp.astro`, `src/pages/index.astro` |
| Page controller: state ↔ fragment ↔ history, search client and status, rendering, live region, keyboard, CSV, print | `src/search/ui/app.ts` |
| Fragment state, defaults, old `?q=` migration (pure; also used by the 404 form) | `src/search/ui/state.ts` |
| Result rendering with highlights (DOM, `textContent` only) | `src/search/ui/render.ts` |
| Highlight pieces and snippets of long addresses / remarks | `src/search/ui/text.ts` |
| Kind, score and match labels | `src/search/ui/labels.ts` |
| CSV export of results | `src/search/ui/csv.ts` |
| Engine filters (kind, program, country) and `unfilteredTotal` | `src/search/engine.ts` |
| Tier-1 download progress, reported by the worker | `src/search/{load,worker,protocol}.ts` |
| Build-time index access: manifest, files, filter options; fails on a missing or stale index | `src/lib/search-index.ts` |
| Serves the index at `/search/` (copied on build, middleware in `astro dev`) | `src/integrations/search-index.ts` |
| Real-page timing bench, `pnpm bench:page` | `tests/bench/search-page.ts` |
| Playwright: 37 new tests per theme project, including axe on six states | `tests/e2e/search.spec.ts` |
| Unit tests for state, migration, snippets, labels, CSV and engine filters; contrast pairs for highlights and result stripes | `tests/unit/search/`, `tests/unit/contrast.test.ts` |

`spike/` is deleted (§15.7.5, §16.5.7), with its `spike:*` scripts.

**The page, top to bottom:**

- **Search box** (`role="search"`), results as you type (60 ms after the last key), Enter to search at once.
- **Filters** in a `<details>` under the box: Type, Program, Country (only values that occur in the data, built from the index at build time) and Minimum score (0–100, default 80). The summary shows "(N active)"; "Reset filters" restores the defaults. A link with filters opens the panel.
- **Status line:** while names load, "Loading the search index (2.3 MB): N%. On a slow connection the first search can take 15 seconds or more; yours will run as soon as names have loaded." with a `<progress>` bar. Then "Searching names; ID numbers, addresses & remarks loading…", then "Searching names, ID numbers, addresses and remarks of 19,635 entries."
- **Results:** a heading "N results for “…”", notes (filters in force and how many match without them; `capped` → "showing the best matches; refine your search"; names only so far; a missing transliteration table), "Download results (CSV)" and "Print".
- **Each result:** the name, linking to `/entity/<dataset>/<id>/` (404 until Phase 5); the score and its label in words ("90 Strong"), with a colored stripe as a second cue; type, programs, countries (four, then "and N more") and listing date; "Matched alias (a.k.a.): …" with the matching words in `<mark>`. Long addresses and remarks are cut to about 180 characters around the first match. The link's `aria-describedby` points at the score and the match, so a screen reader moving through links hears both.
- **Empty state:** what was searched and why nothing showed ("Nothing scored 80 or more", or "N results match without these filters"), three tips, "Clear filters" and "Show weaker matches (minimum score 60)" when they would help, and "No result is not a clearance".
- **Errors:** if tier 1 fails, an alert with the reason, "reload the page", and a link to the downloads. If tier 2 fails, name search keeps working and the status line says so.
- **Without JavaScript:** the search UI is hidden (`.js-only`, new in `global.css`) and the existing `.no-js-only` notice points to the downloads.

### 17.3 Measurements

**Page weight** (`pnpm bench:pages`, live data, KiB, raw / gzip -6):

| Page | HTML | CSS | JS | Total |
|---|---|---|---|---|
| `/` (search) | 31.5 / 7.3 | 14.5 / 3.7 | 17.2 / 7.2 | **61.0 / 16.9** |
| `/help/` | 23.3 / 6.6 | 8.9 / 2.6 | 1.3 / 0.7 | **31.8 / 9.1** |
| `/privacy/` | 9.5 / 3.4 | 8.5 / 2.4 | 1.3 / 0.7 | **18.0 / 5.8** |
| `/404.html` | 8.9 / 2.9 | 8.9 / 2.7 | 1.5 / 0.9 | **17.6 / 5.6** |
| Other pages | unchanged from §16.2 | | | |

- **Home HTML** grew from 2.8 to 7.3 KiB gzipped: the 72 program and 194 country options and the embedded manifest (§15.7.1).
- **Home JS:** the page script is 15.4 KB raw / 6.2 KB gzipped, plus a shared 0.6 KB chunk (`state.ts`, also used by the 404 page) that the report does not count. No zod, scorer or MiniSearch code reaches the page bundle.
- **On top, fetched by the page:** the worker (31.7 KB / 11.0 KB gzipped), tier 1 (2.33 MB gzipped) and tier 2 (1.54 MB). The 404 page loads no index.
- **Build:** about 0.9 s for 7 pages with live data (peak RSS ~490 MB). `dist/` is 52 MB: 14 MB of it the raw index (served gzipped), 23 MB `entities.json`.

**Time to search on the real page** (`pnpm bench:page`, Chromium 161, Ryzen 5 5600X, live data, `#q=vladimir putin`, medians of 5 runs, ms from navigation start):

| Profile | DOM ready | Names searchable | First result on screen | Everything loaded |
|---|---|---|---|---|
| **Desktop**, no throttling | 34 | **326** | **364** | 504 |
| **Slow 4G at the server** (1.6 Mbps shared, 150 ms per response) + 4× CPU on the main thread | 610 | **12,898** | **12,923** | 20,857 |

The second row throttles the network at the test server, so the worker's index downloads are slowed too; DevTools cannot do that (§13.3). Its CPU throttling reaches only the main thread.

**The §15.5 main-thread proxy** (`pnpm bench:search --runs 3`, medians), for comparison with Phase 2:

| Profile | Names searchable | First result | Tier 1 download / load | Query median / p95 / worst |
|---|---|---|---|---|
| Desktop, worker | 0.30 s | 0.34 s | 55 ms / 230 ms | 2.8 / 10.3 / 27 ms |
| Mobile proxy, main thread (Slow 4G, 4× CPU) | **13.0 s** | +50 ms | 12.0 s / 0.87 s | 12.0 / 41.8 / 108 ms |

The streamed, progress-reporting tier-1 read costs nothing measurable (load 230 ms against 246 ms in §15.5). The slow-network first search still waits about 13 s, almost all of it downloading 2.33 MB; the page now shows a percentage and says the wait can exceed 15 seconds (§15.7.3).

**Accessibility** (axe-core, WCAG 2.0/2.1/2.2 A and AA plus best-practice, live data):

| Theme | States | Violations | Needs review | Rules passed |
|---|---|---|---|---|
| System light | loading, names only, results, empty, filters open, error | **0** | 0 | 45–46 |
| System dark | same six | **0** | 0 | 45–46 |
| Saved dark under system light | same six | **0** | 0 | 45–46 |
| Saved light under system dark | same six | **0** | 0 | 45–46 |

The same six states run in Playwright on the fixture in CI, in both projects and with the opposite theme saved (24 axe tests per run). An early run flagged `<kbd>↓</kbd>` for review (axe cannot judge symbol-only text); the keys are now named in words.

**Tests:** 289 unit tests pass (255 in Phase 3; the golden gate passes locally on live data and skips on the fixture). Playwright runs 170 tests (85 per theme project, 96 in Phase 3) in about 16 s. The whole CI sequence (`data:fixture` → `data:export` → `index:build` → `build` → `test:e2e`) also passes in a fresh clone of the branch. On PR #10 the CI job passed in 1 min 38 s on a GitHub-hosted runner (1 min 5 s in Phase 3).

### 17.4 Differences from the plan, and choices within it

None of these changes a decision in §2.

1. **Filters run in the engine** (`SearchOptions.filter`), before the result limit, and never change a score. Responses also carry `unfilteredTotal`, for "N results match without the filters".
2. **The index is served at `/search/`.** The build copies the manifest and the files it names from `data/index/` (or `$SSS_INDEX_DIR`); `astro dev` serves them from there. Like the downloads, the build **fails if the index is missing or was built from another snapshot**: the manifest now records each dataset's source `sha256` next to `dataAsOf`. `INDEX_FORMAT` is unchanged (the field is optional).
3. **History:** the first change after a pause in typing adds a history entry, and the rest of that burst replaces it, so Back steps through searches, not letters. A burst ends with Enter, leaving the box, a filter change or Back/Forward. Each filter change adds an entry. `popstate` and `hashchange` both apply the fragment (deduplicated). A fragment with no search key, such as the skip link's `#main`, is ignored rather than clearing the search.
4. **Unknown filter values in a link** (e.g. a program that has left the list) are dropped and the fragment is rewritten in place.
5. **Load progress** is real: the worker streams tier 1 and reports bytes received against the manifest's sizes (§17.3).
6. **Results are shown 50 at a time** ("Show more results (N more)", which moves focus to the first new result). The engine is asked for all results (limit 2,000; rescoring caps candidates at 300 per field), so **the CSV holds every result**, and printing renders all of them first (`beforeprint`).
7. **CSV export** matches the downloads' conventions (UTF-8, no byte-order mark, CRLF, lists joined with "; "). Columns: rank, score, label, name, kind, programs, countries, listed_on, matched_field, matched_text, match_detail, entity_id, dataset, data_as_of, url. Unlike the downloads, text cells that start with `= + - @`, a tab or a carriage return get a leading apostrophe, because this file is made to be opened in a spreadsheet. File name: `sanctions-search-<query>-<dataAsOf>.csv`.
8. **Print:** the search form, status, nav and buttons are hidden; a line gives the search, minimum score, filters, data date and print date; each result prints its absolute entity URL; highlights print underlined.
9. **Keyboard**, beyond §7.3: Home/End jump to the first or last result, Up on the first result returns to the box, and Esc clears the box in every browser. When a new response replaces the list (tier 2 arriving, a late reply), focus stays on the same entry.
10. **The live region** (`role="status"`) announces "N results for “…”" (plus the filters), at once after Enter or a filter change and 0.8 s after typing stops; and once "The search index is still loading. Results will follow." if a search waits for tier 1.
11. **New styles:** `--color-mark` for highlights (contrast-tested in both themes), `.js-only`, `.print-only`, and a global `[hidden] { display: none !important }` so the attribute always beats a component's `display`.
12. **Performance marks** `sss:names-ready`, `sss:first-result` and `sss:details-ready` let `pnpm bench:page` time the real page.
13. **§8 layout:** the UI code is in `src/search/ui/`, beside the engine; §8 does not list it.

### 17.5 Findings for later phases

1. **Phase 5: entity URLs** (done, §18). Results and the CSV link to `/entity/<dataset>/<sourceId>/`, with `dataset` and `sourceId` passed through `encodeURIComponent` (`entityPath()` in `src/search/ui/csv.ts`). The entity pages must use the same paths; until they exist the links 404, as expected. The E2E test clicks a result and checks the URL only.
2. **"Show more" is not covered by E2E** (done in Phase 5 with a bigger fixture, §18.1): the fixture has 9 entities, and results come 50 at a time. A larger fixture (Phase 5 or 6) or a test-only page size would cover it.
3. **Phase 6: `deploy.yml`** must run `pnpm index:build` (as well as `data:export`) before `astro build`, against the same snapshot; otherwise the build stops with a clear message. CI already does this on the fixture.
4. **Phase 7: GoatCounter** must count `location.pathname` only (its default includes the query string, which no longer holds searches, but should still be stripped as §7.4 says). It never sees the fragment.
5. **Slow networks:** the first search on Slow 4G is still about 13 s (§17.3). If that needs to improve, the next lever is still the per-name display table in `summary.json` (§15.7.3), or Brotli if Pages ever serves it.
6. **Downloads and CSV formulas:** the bulk CSV downloads do not neutralize formula-like cells, by design (they are data files); the search export does. If you want the same in the downloads, it is a one-line change in `csvField()`, at the cost of altering a few values.

## 18. Phase 5 results (measured 2026-12-21)

**Entity, tombstone and change pages are built as §7.1 and §7.2 describe.** No decision in §2 changes. The choices you made before the phase are in §18.1; the other differences from the plan are in §18.4.

### 18.1 Decisions (asked 2026-12-21)

| Question | Decision |
|---|---|
| OFAC records 9,325 of the 9,365 relationships between listed entries on one side only. Show the reverse direction? | **Yes.** Each page has "Related entries" (as recorded on the entry) and "Entries that name this one" (worked out at build time). The longest list in the live data is 142 rows (`ofac-sdn:4697`). |
| Index the per-date change pages, which name removed entries? | **Index everything.** `/changes/` and `/changes/<date>/` are indexed and in the sitemap; only tombstones are `noindex`. |
| RSS item contents | **Counts and names.** Title `OFAC SDN +12 −3 ~41 (December 18, 2026)`; content lists the names added, removed and changed, linked, cut at 50 per group with "and N more". |
| Covering "Show more" in E2E | **A bigger fixture.** 60 generated organizations (`CRESTLINE FLEET 01 LIMITED` … `60`, ids 2001–2060, each owned by 1006) in both fixture versions, so the change log is unchanged. The fixture now has 69 entries. |
| Websites and email addresses | **Plain text**, never links to a sanctioned party's site. |
| Entry history from the change logs | **Yes**, a History section when the entry appears in a change log, each date linked to its page. |
| Layout of `/changes/` as it grows | **One page**, a table per year, newest first. |

### 18.2 What was built

| Piece | Where |
|---|---|
| Entity route: a page per live entry and a tombstone per removed one, at the paths `entityPath()` builds | `src/pages/entity/[dataset]/[id].astro` |
| Entity page, tombstone, facts and history components | `src/components/entity/` |
| Their styles, in the shared stylesheet (§18.3) | `src/styles/entity.css` |
| Build-time data: entities, tombstones, change logs, reverse relationships, histories, where an id leads | `src/lib/entity-data.ts` |
| Pure helpers: reverse relationships, history, field and script names, fact groups, counts | `src/lib/entity-view.ts` |
| Changes index, per-date pages, RSS feed (`@astrojs/rss`) | `src/pages/changes/`, `src/lib/feed.ts` |
| Sitemap rules: tombstones left out, entity pages in their own chunk | `src/lib/sitemap.ts`, `astro.config.mjs` |
| Fixture fragments repeated with numbered ids (`repeat` in `versions.json`) | `pipeline/datasets/ofac-sdn/fixture.ts`, `fixtures/entities/fleet.xml` |
| `pnpm bench:pages` summarizes entity pages (median, p95, largest, total) | `tests/bench/page-weight.ts` |
| Playwright: `entity.spec.ts`, `changes.spec.ts`, new routes in `ROUTES`, search → entity page, "Show more" | `tests/e2e/` |
| Unit tests for the helpers, the feed and the sitemap rules | `tests/unit/entity-pages.test.ts`, `tests/unit/pipeline/fixture.test.ts` |

**The entity page, top to bottom:**

- **Header:** a link to the list's Data page, the name (`h1`), a kind badge in words, then list, programs, listing date, countries, sanction types, legal authorities and the entry id.
- **"Official record on the OFAC Sanctions List Search"** as a button, with "This page is an independent copy of the publisher's data as of … Always verify a possible match on the official record." The adapter gains an optional `officialRecordName` for the button text.
- **"Search for similar names"**, which opens `/#q=<name>` (shown only with JavaScript, which the search needs).
- **Sections**, each only when it has data: Names and aliases (a table with type, script when any name is not Latin, and a "Weak alias" column when any alias is weak, with a line on what weak means); Identity documents and numbers (columns shown only when some row has them); Addresses, with other-script versions; Personal / Organization / Vessel / Aircraft details; Related entries; Entries that name this one; Sanctions notes; Remarks; History.
- **Footer:** "Data as of …", the list, the disclaimer and the official record.
- **Print:** site header controls, the button and the search link are hidden; the official record URL and the page's own URL are printed; rows and addresses do not split across pages.

**Tombstones** show the name, "Removed from the … on <date>", a link to that date's change page (or to `/changes/` if there is none), a line that removal from this list says nothing about other lists, and the History section. No kind, programs or official-record link. `noindex`, no canonical URL, not in the sitemap.

**Changes:** `/changes/` has the RSS link, the data dates and a table per year (date, list, added, removed, changed). With only a baseline snapshot, as the live data has today, it says "No changes recorded yet". `/changes/<date>/` lists, per list, the counts, both data dates, and the entries added, removed and changed (with the fields in words), each linked; previous / next update links. Links say "(since removed)" or "(since listed again)" when an entry's state has changed since. "Changes" is in the header nav, and How to search, About and Data link to it.

**Sitemap:** `sitemap-index.xml` → `sitemap-pages-0.xml` (site and change pages) and `sitemap-entities-0.xml` (live entity pages). Tombstone paths are read from the snapshot when `astro.config.mjs` loads.

### 18.3 Measurements

**Build with live data** (19,635 entity pages, 7 site pages, 4 cores with `taskset` as in §13.5, Ryzen 5 5600X):

| | Phase 0 spike (§13.5) | Phase 5 |
|---|---|---|
| Wall time | 8.5 s typical | **11.8–12.9 s** (7 runs) |
| Peak RSS | ~610 MB | **528–557 MB** |
| `dist/` | 82 MB (placeholder pages) | **266 MB** (19,676 files) |

`dist/` holds 213 MB of entity pages, 39 MB of downloads and 14 MB of search index. The sitemap of entity pages is 1.57 MB with 19,635 URLs (the limit per file is 45,000; the plugin starts a second file past it).

**Scoped styles on 20k pages.** The first build was 384 MB on disk, and an entity page 20.5 KB. A third of each page was Astro's scoped-style overhead: a `data-astro-cid-*` attribute on every element (~5 KB) and an inline `<style>` (~2.3 KB). The entity styles moved to `src/styles/entity.css`, bundled into the shared stylesheet (+1.5 KB raw / +0.3 KB gzipped for every page, cached once). The same entry is now 14.5 KB, and `dist/` 266 MB.

**Page weight** (`pnpm bench:pages`, KiB, raw / gzip -6; HTML, CSS, JS and total as in §16.2):

| Page | HTML | CSS | JS | Total |
|---|---|---|---|---|
| Entity, median (live) | 11.1 / 3.4 | 10.3 / 2.8 | 1.3 / 0.7 | **21.4 / 6.2** |
| Entity, 95th percentile (live) | 12.2 / 3.8 | 10.3 / 2.8 | 1.3 / 0.7 | **22.5 / 6.6** |
| Entity, largest (live, `ofac-sdn:18647`) | 27.7 / 7.9 | 10.3 / 2.8 | 1.3 / 0.7 | **38.0 / 10.7** |
| Tombstone (fixture) | 8.0 / 2.7 | 10.3 / 2.8 | 1.3 / 0.7 | **18.3 / 5.5** |
| `/changes/`, empty (live) | 8.4 / 2.8 | 10.5 / 2.9 | 1.3 / 0.7 | **18.7 / 5.6** |
| `/changes/<date>/` (fixture) | 9.2 / 2.9 | 10.6 / 3.0 | 1.3 / 0.7 | **19.5 / 5.7** |
| `/` (search) | 31.6 / 7.3 | 16.3 / 4.0 | 17.2 / 7.2 | **62.9 / 17.3** (61.0 / 16.9 in §17.3) |
| Other site pages | +0.1–0.2 KiB (the Changes nav link; How to search +0.6 for its new paragraph) | +1.5 / +0.3 (shared CSS) | unchanged | |

All 19,635 entity pages together: 212.5 MiB raw, 66.2 MiB gzipped. The RSS feed on the fixture is 1.6 KB.

**Accessibility** (axe-core, WCAG 2.0/2.1/2.2 A and AA plus best-practice):

| Where | Pages | Violations | Needs review | Rules passed |
|---|---|---|---|---|
| Live data, system light / dark, saved dark under light, saved light under dark | `/changes/` (empty) and 9 entity pages: a vessel, an aircraft, Arabic and Chinese names, weak aliases with many addresses, an off-list relationship, the longest page (18647), 7157, and the 142-row "named by" list (4697) | **0** | 0 | 39 (changes), 47 (entity) |
| Fixture, in Playwright (CI) | entity, tombstone, `/changes/`, `/changes/<date>/` in both projects and with the opposite theme saved (via `ROUTES`), plus entities 1003–1006 in both themes | **0** | 0 | |

**Tests:** 303 unit tests (289 in Phase 4; the golden gate passes on live data and skips on the fixture). Playwright runs 242 tests (121 per theme project, 170 in Phase 4) in about 22 s. The whole CI sequence (`data:fixture` → `data:export` → `index:build` → `build` → `test:e2e`) passes in a fresh clone of the branch.

### 18.4 Differences from the plan, and choices within it

None of these changes a decision in §2.

1. **Sanctions facts are grouped apart.** Facts about the sanctions rather than the entry (secondary sanctions risk, "Additional sanctions information", directive and statute notes, "Transactions prohibited …") go under "Sanctions notes"; the rest under "Personal / Organization / Vessel / Aircraft details". The rule is one regular expression in `src/lib/entity-view.ts`.
2. **Script names** come from `Intl.DisplayNames`, except Hans and Hant, which ICU calls just "Simplified" and "Traditional": the page says "Chinese (simplified)" and "Chinese (traditional)".
3. **Entity styles are global, not scoped** (§18.3), with `entity-` class names.
4. **Page data is not passed as props.** `getStaticPaths` passes only the id; the page looks the entity up in `getEntityData()`, which loads the snapshot once per build.
5. **Tombstones for re-listed entries:** if one were left in `tombstones.json`, the live page wins, so a path is never built twice.
6. **The feed** carries the 100 newest updates, with an `atom:link rel="self"`; items are dated midnight UTC of the change log's date.
7. **CSV encoding (§14.4.1)** was already covered by Phase 3: the Data pages say how to open the CSVs as UTF-8 in Excel. Nothing more was done.
8. **§8 layout:** `src/components/entity/` and `src/styles/entity.css` are new.

### 18.5 Findings for later phases

1. **Output size and the 1 GB Pages limit.** `dist/` is 266 MB for one list, so about four lists of this size would reach GitHub Pages' 1 GB limit (§12 assumed 82 MB per list from the spike). The site will not need it for v1, but before more datasets: the next savings are the shared page frame (the `<head>`, header and footer are 7.2 KB of a median 11.3 KB entity page; the header alone, with the theme switch's icons, is 3.6 KB), serving downloads from a release asset instead of the site, or not building entity pages for some lists.
2. **Phase 6: `deploy.yml`** builds about 20k pages in roughly 12 s locally; on a runner expect under a minute. The upload artifact has ~19,700 files.
3. **Phase 6: the first change log.** The live site will show "No changes recorded yet" until the first refresh after the baseline. That refresh's change page and feed item are the first real test of the Changes pages at scale; an update with thousands of changes renders every name on one page.
4. **Phase 7: Search Console.** Submit `sitemap-index.xml` (§16.5.2); it now points at the two chunks.
5. **Old entity links.** The old site had no entity pages, so no redirects are needed.

## 19. Phase 6 results (measured 2026-12-21)

**The automation is built as §4, §5.3–§5.4 and §9 describe.** No decision in §2 changes. The workflows have not run on GitHub yet: GitHub dispatches only workflows that are on the default branch (§19.6.1), so their first real runs come in Phase 7.

### 19.1 Decisions (asked 2026-12-21)

| Question | Decision |
|---|---|
| Issues were turned off on the repository, so a `refresh-failure` issue could not be opened | **Issues turned on**, and the `refresh-failure` label created. |
| How `refresh.yml` and `deploy.yml` behave off `master` | **Dry run off `master`.** The refresh commits in the runner but never pushes to `data` and never touches issues; the deploy builds, smoke-tests and uploads the artifact but skips `deploy-pages`. |
| OFAC republishes byte-identical XML under a new `Last-Modified` | **Commit, no deploy.** The new `Last-Modified` is committed to `data` so the next check stops at HEAD instead of downloading 111 MB again. |
| The leftover `gh_pages` `/docs` Pages source | **Tried the API** (`PUT /pages` with `build_type=workflow`). GitHub accepted it (204) but kept the field; it is left alone until Phase 7 deletes `gh_pages`. |

### 19.2 What was built

| Piece | Where |
|---|---|
| The orphan `data` branch: the 2026-12-18 baseline from `pnpm data:refresh` (19,635 entities) and a README describing the branch. Pushed to origin. | `data` branch, commit `b1b26c8` |
| Daily refresh: check → fetch → commit as `github-actions[bot]` → heartbeat → deploy → failure issue | `.github/workflows/refresh.yml` |
| Deploy: code + `data` checkout, `data:export` and `index:build` on the same snapshot, timed build, size report, smoke test, `upload-pages-artifact` → `deploy-pages` | `.github/workflows/deploy.yml` |
| Dependabot for npm and Actions, weekly and grouped | `.github/dependabot.yml` |
| CI: golden search tests on a checkout of `data`, smoke test on the fixture | `.github/workflows/ci.yml` |
| What to commit, the heartbeat, whether to deploy | `pipeline/ci/refresh-plan.ts` |
| The failure issue's body | `pipeline/ci/failure-issue.ts` |
| Site size per list against the 1 GB Pages limit, with build time and memory | `pipeline/ci/site-report.ts` |
| Smoke E2E for any snapshot, `pnpm test:smoke` | `tests/smoke/`, `playwright.smoke.config.ts` |
| 28 new unit tests (heartbeat age, summary handling, the plan CLI on a real git checkout, the issue body, the size report, refresh commit messages, the cron matching the site text) | `tests/unit/pipeline/ci.test.ts`, `tests/unit/pipeline/refresh.test.ts`, `tests/unit/toolchain.test.ts` |

**How a refresh run goes** (`refresh.yml`):

1. Check out the code and the `data` branch into `data/live`. Run `node pipeline/refresh.ts --out data/live` (plus `--force` from the `force` input). The JSON summary goes to `refresh.json` and the report to `refresh.log`; both are kept as an artifact for 30 days.
2. `refresh-plan.ts` decides, from the summary and the checkout:
   - **commit** when the refresh wrote anything. The message is the refresh's own `commitMessage` (§14.4.2): `ofac-sdn: data as of … (+N −N ~N)`, `ofac-sdn: baseline, …` or `ofac-sdn: data as of … republished unchanged (Last-Modified …)`. Several datasets get a subject line and one line each. It deploys only for `updated` and `baseline`.
   - **heartbeat** when nothing was written and the branch's last commit is more than 45 days old: `lastChecked` in every `meta.json`, message `heartbeat: no data change in N days (checked …)`. No deploy.
   - **none** otherwise.
3. On `master`, push to `data` and call `deploy.yml` with the commit just pushed, so the site is built from exactly that snapshot.
4. On failure of the refresh or the deploy, open an issue labelled `refresh-failure`, or comment on the open one. It gives the run link, each dataset's status and reason, failed sanity checks, up to 20 invalid entities, how to override with **force**, and the last 80 lines of the log. After the next successful run, open `refresh-failure` issues are closed with a comment.

Concurrency: refresh runs are in the group `refresh`; `deploy.yml` is in `pages` (workflow level, never cancelled), whether it runs on its own or is called by the refresh.

### 19.3 GitHub settings now

- **Pages source:** already "GitHub Actions" (`build_type: workflow`) before this phase. The live site is still the 2025-09-16 deployment from `gh_pages`. Nothing was deployed.
- **`github-pages` environment:** deployments are allowed from `master` and `gh_pages` only, a second guard against deploying from a branch. Remove `gh_pages` from it in Phase 7.
- **Issues:** turned on; label `refresh-failure` exists.
- **Branches:** `data` (orphan) and `phase-6` pushed.

### 19.4 Measurements

**First refresh into the `data` worktree** (Ryzen 5 5600X): 7.4 s wall, 697 MB peak RSS (HEAD 1.5 s, download 2.5 s, parse 3.0 s). `entities.ndjson` is byte-identical to the Phase 1 snapshot. OFAC had not published since 18 December. In a scratch clone, a scheduled-style run stopped at HEAD in 0.6 s (plan: none); a forced run produced `ofac-sdn: data as of 2026-12-18 (+0 −0 ~0)` as `github-actions[bot]` (plan: commit + deploy).

**The deploy sequence locally** (live data, `taskset` 4 cores as in §13.5), with the size report `deploy.yml` prints:

| | Phase 5 (§18.3) | Phase 6 |
|---|---|---|
| Pages built | 19,642 | 19,643 |
| Astro build, wall | 11.8–12.9 s | **10.4 s** |
| Peak RSS | 528–557 MB | **534 MB** |
| Output | 266 MB (MiB, `du`) | **278.8 MB** (decimal; the same 266 MiB), **19,676 files** |

| List | Entity pages | Pages size | Downloads | List total | Share of 1 GB |
|---|---|---|---|---|---|
| ofac-sdn | 19,635 | 222.8 MB | 40.0 MB | **262.8 MB** | **26.3 %** |
| shared (site pages, search index 14.1 MB, assets) | | | | 16.0 MB | 1.6 % |

The whole site is 27.9 % of the limit, leaving room for about two more lists of this size (§18.5.1). The report warns from 75 % and fails the deploy above 100 %. The Pages artifact excludes hidden files, so `dist/.prerender/` is not uploaded.

**Smoke test:** 5 pass and 1 skips on live data (no tombstones in a baseline) in 4.1 s; 6 pass on the fixture in 2.4 s. Removing `search/manifest.json` from `dist/` fails it.

**A large first change log (§18.5.3).** A fake previous snapshot (dated 2026-12-11), refreshed to the real 12-18 file with `--force`, gave **+1,511 −800 ~4,532**:

| | Size | Notes |
|---|---|---|
| `changes/2026-12-18.json` | 964 KB | |
| `/changes/2026-12-18/` | **1.27 MB raw / 124 KB gzip** | 6,860 list items, 18,320 DOM nodes |
| `/changes/feed.xml` (one item) | 23 KB | 50 names per group, then "and 1461 more" / "and 750 more" / "and 4482 more" |
| Build | 20,444 pages in 10.8 s, 576 MB peak | 800 more tombstone pages |

The change page loads in 0.19 s on a desktop. With Slow 4G and 4× CPU throttling, the first paint comes at 0.56 s and the page is loaded at 1.29 s. axe finds 0 violations (it takes 21 s on this page). It renders correctly; see §19.6.4 for two presentation points.

**Lint:** `actionlint` 1.7.12 with `shellcheck` 0.12 reports nothing in `ci.yml`, `deploy.yml` or `refresh.yml`. Its only finding is in the legacy `publish.yml` (`setup-python@v4` too old), which Phase 7 deletes.

**Tests:** 331 unit tests (303 in Phase 5), with the golden gate run against the `data` worktree. Playwright: 242 E2E tests and 6 smoke tests on the fixture. The CI sequence passes locally.

### 19.5 Differences from the plan, and choices within it

None of these changes a decision in §2.

1. **Cron `5 23 * * *`**, 23:05 UTC, a few minutes past the hour, when GitHub's scheduler is busiest. `site.refreshSchedule` ("every day at about 23:00 UTC") is now true. It is still a string, not a flag; a unit test keeps it and the cron in step.
2. **Permissions:** as §9, plus `contents: read` for the jobs that check out code. `deploy.yml` sets `pages: write` and `id-token: write` on its deploy job only. The refresh's issue jobs have `issues: write`, and the deploy it calls has the deploy's permissions.
3. **Refresh summary (`pipeline/refresh.ts`):** baseline and republished-unchanged refreshes now carry a `commitMessage`. A failed dataset is reported with status `failed` and `error`, not the initial `unchanged`.
4. **A forced refresh of unchanged data** reports `updated` (+0 −0 ~0), commits the new `fetchedAt` and redeploys. That makes **force** the manual "rebuild and redeploy from fresh" path.
5. **Failure issues** cover the refresh and the deploy it calls. A failed deploy on a push to `master` is a code problem and is left to GitHub's failed-run email.
6. **Smoke test:** a separate Playwright config with one project (`pnpm test:smoke`). It picks its entries from the snapshot, so the same suite runs on live data in `deploy.yml` and on the fixture in CI.
7. **Golden tests in CI** check out `data` into `data/golden`, which is gitignored, so Biome and the fixture build never see it. With `SSS_GOLDEN_DATA_DIR` set, the suite fails rather than skips if the checkout is not real data.
8. **`data` branch layout (§5.3)** adds a README. `changes/` appears with the first change log; git does not keep empty folders.
9. **Locally, `data/live` is a worktree of `data`** (`git worktree add data/live data`). The Phase 1 snapshot was moved to `data/scratch/`. Because `data/live` exists, a plain local `pnpm build` uses live data, so local E2E runs need `SSS_DATA_DIR=data/fixture` (or `data/scratch/fx-build.sh`).
10. **Dependabot** holds back TypeScript majors (§13.6.5) and `@types/node` majors (the Node 26 pin).

### 19.6 Not done, and findings for Phase 7

1. **No dry run on GitHub, and no real-runner measurement (§13.6.6, §18.5.2).** `gh workflow run deploy.yml --ref phase-6` returns `HTTP 404: workflow deploy.yml not found on the default branch`. GitHub dispatches only workflows that exist on `master`. Both workflows were checked locally instead (§19.4). In Phase 7:
   - the merge to `master` triggers `deploy.yml` (push to `master`): that is the first production deploy, and its "Site size" step gives the runner's build time, memory and file count;
   - after that, `gh workflow run refresh.yml -f force=true` exercises the whole refresh path on `master`: commit, push, the deploy call and issue closing. Expect a `+0 −0 ~0` commit on `data` if OFAC has not published.
2. **Scheduled runs and Dependabot start only once the files are on `master`** (Phase 7). Until then nothing runs on its own.
3. **CI on the Phase 6 PR** is the first GitHub run of the golden tests against `data`.
4. **The change page at scale** (from §19.4): names are listed in id order, not alphabetically, which makes 1,500 names hard to scan, and counts lack thousands separators ("1511 added"). Both are small changes in `src/pages/changes/[date].astro`; worth doing before the first real large update.
5. **Phase 7 clean-up:** delete `publish.yml` with the rest of the legacy code; remove `gh_pages` from the `github-pages` environment's allowed branches when the branch is deleted. The leftover Pages `source` field should then go with it.
6. **Branch protection** for `data`: none is set. The refresh pushes with `GITHUB_TOKEN`, so protecting `data` would need an exception for GitHub Actions. Optional.

## 20. Phase 7 results (2026-12-21)

**Launch preparation was done on `phase-7` (PR #14), and the launch followed on 2026-12-22 UTC (§20.4).** No decision in §2 changes.

### 20.1 Before launch: what was done

| Piece | Where |
|---|---|
| Change page at scale (§19.6.4): names in each group sorted alphabetically; counts grouped by thousands on the page, the changes index and the feed | `src/pages/changes/[date].astro`, `sortedByName()` and `countsText`/`countsWords` in `src/lib/entity-view.ts`, `src/lib/feed.ts` |
| Legacy app removed (§8): `bin/`, `publish.yml`, `pyproject.toml`, `uv.lock`, `.python-version`, the old `public/` (`index.html`, `app.js`, `sql-wasm.*`) and `demo.gif` | |
| `site-public/` moved into `public/`; Astro's `publicDir` option dropped (§13.6.5, §16.5.6) | `public/`, `astro.config.mjs`, `scripts/render-images.ts` |
| Python and legacy-build entries removed from `.gitignore`, `tsconfig.json` and Biome's excludes | |
| GoatCounter counting, **off** until a site code is set (no account yet) | `src/lib/analytics.ts`, `src/layouts/BaseLayout.astro`, `site.goatcounter` in `src/site.config.ts` |
| Privacy page analytics wording, checked against GoatCounter's privacy policy | `src/pages/privacy.astro` |
| New README with a screenshot, and CONTRIBUTING (adding a dataset) | `README.md`, `docs/screenshot.png`, `CONTRIBUTING.md` |
| 6 new unit tests (name order, grouped counts, GoatCounter) | `tests/unit/entity-pages.test.ts`, `tests/unit/analytics.test.ts` |

**Name order on the change page.** `Intl.Collator("en")` with case, accents and punctuation ignored and numbers compared as numbers, then the exact name, then the id. So `'ABD AL-NASIR, Hajji` files under A (OFAC writes the Arabic ʿayn as a leading apostrophe), and `FLEET 2` comes before `FLEET 10`. The RSS feed keeps id order for its first 50 names per group: alphabetical order would fill every item with names starting with A or digits.

**Checked against the simulated large diff (§19.4,** `data/scratch/bigdiff-prev.ts`, +1,511 −800 ~4,532): headings read "Added (1,511)", "Removed (800)", "Changed (4,532)"; the summary "1,511 added, 800 removed, 4,532 changed"; the feed title "OFAC SDN +1,511 −800 ~4,532 (December 18, 2026)" and "and 1,461 more"; the changes index 1,511 / 800 / 4,532. The added list runs `3A-MGU`, `3DATA`, `2397639 ONTARIO LTD`, `A7 AGENT …`, `'ABD AL-NASIR, Hajji`, `ABDAOUI, Youssef` … `ZULETA NOSCUE, Alonso`. The build took 11.4 s for 20,444 pages.

**GoatCounter (§7.4, §17.5.4).** Not GoatCounter's `count.js`, but an inline script of about 20 lines, so no third-party script is ever loaded (§2). When `site.goatcounter` is set, each page, once loaded, sends one `POST https://<code>.goatcounter.com/count?p=<location.pathname>`:

- nothing else: no query string, fragment, title, screen size or referrer;
- `referrerPolicy: "no-referrer"` and `credentials: "omit"`, so not even this site's address or a GoatCounter login cookie goes with it;
- it does nothing off the production host (`localhost`, `astro preview`, tests), in a frame, in an automated browser (`navigator.webdriver`), or before a prerendered page is shown;
- the site code is checked at build time (`[a-z0-9-]`), so a typo cannot make a bad URL.

What GoatCounter does with the request, from its privacy policy (8 June 2025) and help pages: it keeps aggregate counts only (paths and referrers per hour; browser, system, location, language and screen width totals); it stores no IP addresses or full User-Agent headers; it keeps site + IP + User-Agent in memory for up to 8 hours to recognise a returning visitor; it stores nothing in the browser. The Privacy page now says this in plain words, and that GoatCounter receives the IP address and user agent with the request, as any server does. The old text also claimed GoatCounter "sees the referring site, screen size"; this script sends neither.

To turn it on: create the GoatCounter site and set `goatcounter: "<code>"` in `src/site.config.ts`. Optionally switch off "collect individual pageviews" and the referrer/screen-size fields in GoatCounter's settings.

### 20.2 Before launch: measurements

**Tests:** 337 unit tests pass (331 in Phase 6), with the golden gate on the `data` worktree. Playwright: 242 E2E tests on the fixture (26 s), 6 smoke tests on the fixture and 5 (+1 skipped: no tombstones in a baseline) on live data. `pnpm check`: 0 errors.

**Live-data build** (local, Ryzen 5 5600X, all cores): 19,643 pages in 11.3 s (11.8 s wall), 580 MB peak RSS.

**axe** (WCAG 2.0/2.1/2.2 A and AA plus best-practice) on the live build: 13 page states (home, search with results, search with no result, About, How to search, Privacy, Data, Data › OFAC SDN, Changes, 404, entities 7157, 18647 and 4697) × 4 theme setups (system light, system dark, saved dark under light, saved light under dark) = 52 runs, **0 violations, 0 needing review**.

**Lighthouse 13.9.1** (Chromium 161 headless, live build served gzip-encoded as GitHub Pages serves it, default simulated throttling):

| Page | Mobile: perf / a11y / best practices / SEO | Mobile FCP / LCP / TBT / CLS | Desktop: perf / a11y / BP / SEO |
|---|---|---|---|
| `/` (search) | **100 / 100 / 100 / 100** | 0.9 s / 0.9 s / 0 ms / 0.016 | 100 / 100 / 100 / 100 |
| `/entity/ofac-sdn/7157/` | **100 / 100 / 100 / 100** | 0.8 s / 0.8 s / 0 ms / 0 | 100 / 100 / 100 / 100 |
| `/changes/` | **100 / 100 / 100 / 100** | 0.8 s / 0.8 s / 0 ms / 0 | 100 / 100 / 100 / 100 |
| `/data/` | **100 / 100 / 100 / 100** | 0.8 s / 0.8 s / 0 ms / 0 | 100 / 100 / 100 / 100 |
| `/data/ofac-sdn/` | **100 / 100 / 100 / 100** | 0.8 s / 0.8 s / 0 ms / 0 | 100 / 100 / 100 / 100 |

Lighthouse scores the page, not the search: the 2.3 MB index loads in a worker after the page is usable, so the slow-network first search (about 13 s on Slow 4G, §17.3) does not show here. The home page's small layout shift (0.016) is the status line filling in.

### 20.3 Differences from the plan, and choices within it

None of these changes a decision in §2.

1. **GoatCounter without `count.js`** (§20.1). §7.4 asked for "pathname only"; an inline beacon is the simplest way to guarantee it and keeps the "no third-party scripts" promise on the Privacy page true.
2. **The screenshot is in `docs/screenshot.png`** (a search for "rosnfet oil", typo included). §8 does not list `docs/`.
3. **Leftovers of the old app on the local disk** (`bin/__pycache__/`, `dist-legacy/`, `sdn.csv`, `.venv/`) were never committed. Now that `.gitignore` no longer lists them, they are excluded in this clone's `.git/info/exclude`; they can simply be deleted.

### 20.4 Launch (2026-12-22 UTC)

Each step below was approved on its own.

| Step | Result |
|---|---|
| PR #14 `phase-7` → `rewrite` | Merged (CI 2 m 3 s); `rewrite` at `6b53cc4` |
| PR #15 `rewrite` → `master` | Merged (CI 1 m 47 s); `master` at `fa1d5ee`. `master` was an ancestor of `rewrite` (62 commits behind). |
| First production deploy (run 50960906544, push to `master`) | Success. 03:12:10–03:14:07 UTC, about 2 min: build and smoke test 1 m 7 s, deploy 32 s |
| Forced refresh (run 50975324065, `refresh.yml -f force=true` on `master`) | Success. 04:49:00–04:51:18 UTC. Commit `0e228b4 ofac-sdn: data as of 2026-12-18 (+0 −0 ~0)` on `data` by `github-actions[bot]` (only `meta.json` changes: the fetch time), then the deploy (1 m 3 s + 10 s). The "close failure issue" job ran, the "open" job was skipped; no `refresh-failure` issue exists. |
| `gh_pages` branch | Deleted; its deployment-branch policy removed from the `github-pages` environment, which now allows `master` only |
| Dependabot | Active on `master`: version-update runs for `npm_and_yarn` and `github_actions` ran at 03:12 UTC right after the merge, with the TypeScript and `@types/node` major-version ignores applied; no PRs, so everything is current. Next runs: Mondays. |

**Real-runner measurements** (ubuntu-latest, image `ubuntu26/20261214.36`), from the deploy's "Site size" step (§13.6.6, §18.5.2, §19.6.1):

| | First deploy (push) | Deploy after the forced refresh |
|---|---|---|
| Astro build | 16.2 s wall, peak RSS 542 MB | 14.3 s wall, peak RSS 520 MB |
| Site output | 278.8 MB in 19,676 files, 27.9 % of 1 GB | same |
| OFAC SDN | 19,635 entity pages; pages 222.8 MB + downloads 40.0 MB = 262.8 MB (26.3 %) | same |
| Shared (home, search index, assets) | 16.0 MB (1.6 %) | same |
| Search index step | 4 s (tier 1 2.33 MB gzip, tier 2 1.54 MB gzip) | |
| Refresh (check, fetch, parse, diff, write) | | 0.7 s, 2.8 s, 2.8 s, 0.4 s, 0.1 s; peak RSS 690 MB |

"Room for about 2 more lists the size of the largest" (§18.5.1). The build is far inside the ~10-minute budget of §11 Phase 0.

**Live site checked** at https://bwheel.github.io/SDN_Search/ (curl, then a Playwright script against the live URL):

- All pages and files answer 200 and gzip-encoded: home, entity 7157, Changes, `feed.xml`, Data, Data › OFAC SDN, `entities.csv`, `entities.json`, `meta.json`, `search/manifest.json`, `sitemap-index.xml` and both chunks, `robots.txt`, About, How to search, Privacy, `favicon.svg`.
- Unknown paths get the custom 404 ("Page not found"). The old app's `app.js` and `sql-wasm.wasm` are gone (404).
- Search: "vladimir putin" → 1 result (PUTIN, Vladimir Vladimirovich), 1.0 s from a cold cache; "IMO 9187629" → the vessel ARTAVIL, and the result opens `/entity/ofac-sdn/15036/`. None of the 10 requests the page made carried the search.
- Entity 7157 (FARMACIA VIDA SUPREMA, S.A. DE C.V.) renders with its official-record link to `sanctionssearch.ofac.treas.gov/Details.aspx?id=7157`.
- `sitemap-index.xml` lists the pages and entities chunks; the entities chunk has 19,635 URLs. `entities.csv` has 19,635 rows.
- Footer: "OFAC SDN data as of December 18, 2026. Checked for updates every day at about 23:00 UTC."

**Still to confirm or do after this PR:**

1. **Done:** the first scheduled refreshes ran on 2026-12-23 and 2026-12-24 UTC and succeeded, with no new data. *As written at launch:* **the first scheduled refresh,** 23:05 UTC on 2026-12-22 (the cron reached `master` at 03:12 UTC that day, so none has run yet). Check that it runs, commits to `data`, and deploys.
2. ~~**The Pages `source` field is still there.**~~ **Done 2026-12-22.** `PUT …/pages` with only `build_type=workflow` left `"source": {"branch": "gh_pages", "path": "/docs"}` in place. Sending `{"build_type": "workflow", "source": {"branch": "master", "path": "/"}}` replaced it: leaving `source` out does not remove it, so pointing it at `master` is the cleanest state available. Deploys still come from Actions, no legacy build ran, and the site kept answering 200.
3. **Deferred (§22).** **Search engines** (plan: `plans/search-engines.md`): submit `https://bwheel.github.io/SDN_Search/sitemap-index.xml` in Google Search Console and Bing Webmaster Tools (§16.5.2, §18.5.4); it needs the owner's accounts. The site's `robots.txt` is not at the domain root, so crawlers do not read it there and the sitemap has to be submitted by hand.
4. **Deferred (§22).** **GoatCounter** (plan: `plans/goatcounter.md`): set `site.goatcounter` once the account exists (§20.1).
5. **Deferred (§22).** **Dependabot security updates and vulnerability alerts** (plan: `plans/dependabot-security.md`) are off in the repository settings (only version updates are configured). The plan does not ask for them; turning them on is optional.
6. ~~The remote branches `phase-6` and `phase-7` are merged and can be deleted.~~ **Done 2026-12-22**, along with the local leftovers of the old app (§20.3, item 3).

### 20.5 Plan text brought up to date

- Status line at the top: launched; Phase 0–7 checked in §11.
- §7.4: GoatCounter is an inline beacon, off until a site code is set.
- §8: the layout lists `docs/` (README screenshot) and `public/` as it now is.

## 21. Last check date (2026-12-24)

The site shows when each list was last checked, even if nothing changed. Decisions:

| Question | Decision |
|---|---|
| How the date reaches the site | **Commit and deploy after every successful check.** Replaces "same content: commit, no deploy" (§19.1) and the 45-day heartbeat (§19.2), which the daily commit makes redundant. |
| Where | **The footer of every page and the Data pages.** |
| Format | **Date only, in UTC.** The first two scheduled runs started at 03:15 and 03:07 UTC, about four hours after the 23:05 cron, so the site now says "every day" instead of "every day at about 23:00 UTC". |

- `pipeline/refresh.ts` writes `lastChecked` on every successful run. With no new data the commit is `ofac-sdn: checked 2026-12-24, no change` and changes only `meta.json`.
- A failed check writes nothing, so the date stays at the last successful check.

## 22. Closed (2026-12-24)

The rewrite is complete and live. Left for later, by the owner's decision:

1. **A better URL**, as its own project. It comes before the rest.
2. **Search engines** (`plans/search-engines.md`): the property and sitemap belong to one address, so submit the new one.
3. **GoatCounter** (`plans/goatcounter.md`).
4. **Dependabot security alerts and updates** (`plans/dependabot-security.md`), optional.
