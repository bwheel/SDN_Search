# Super Sanctions Search — Rewrite Plan

Status: **draft for review** · Written 2026-12-20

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
| Name | **Super Sanctions Search** (repo / URL stay `SDN_Search` for now) |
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
- **Gotcha handled:** pushes made with `GITHUB_TOKEN` don't trigger other workflows, and the `data` branch has no workflow files. So `refresh.yml` calls `deploy.yml` directly as a reusable workflow (`workflow_call`) when data changed.
- **Gotcha handled:** GitHub disables scheduled workflows after 60 days without repo activity. Data commits normally keep the repo active. As a backstop, `refresh.yml` commits a heartbeat (`lastChecked` in `meta.json`) to `data` if its last commit is more than 45 days old.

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

1. **Check:** `HEAD` (or conditional `GET` with `If-Modified-Since`). If unchanged, exit successfully.
2. **Fetch:** stream to disk. If the sha256 matches the previous one, exit (only the timestamp changed).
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
| `/?q=…&kind=…&program=…&country=…&min=…` | Same page; URL holds the full search state (bookmarkable, back button works) |
| `/entity/ofac-sdn/<id>/` | Entity page (no JS needed). Tombstone if delisted. |
| `/changes/` | Recent updates: date, +/−/~ counts per dataset |
| `/changes/<date>/` | Details of one update, with links to entities and tombstones |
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
  - Related entities, as internal links;
  - Remarks.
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

GoatCounter (free for non-commercial use; you create the account). It's configured to send **pathname only**: the query string is stripped, so `?q=` searches are never recorded. It loads after page load, and the site degrades cleanly if it's blocked.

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
public/   (favicons, robots.txt, fonts)
PLAN.md  README.md  CONTRIBUTING.md (how to add a dataset)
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
| `refresh.yml` | `schedule` daily (~23:00 UTC, after the US business day), `workflow_dispatch` (`force` input) | §5.4; heartbeat; failure issue; calls `deploy.yml` if changed | `contents: write`, `issues: write` (+ deploy's) |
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

- [ ] **Phase 0: groundwork and spike**
  - Create the `rewrite` branch. Scaffold Astro + TypeScript + pnpm + Biome + Vitest + Playwright. Set up the CI skeleton.
  - Spike: parse the real Enhanced XML and build a prototype name index. **Measure** index size, worker load time, query latency, and full Astro build time and memory for ~20k pages.
  - **Decision gate:** confirm the tiered-index budget and that builds stay under ~10 minutes.
- [ ] **Phase 1: data pipeline**
  - Adapter interface and registry, OFAC SDN adapter (streaming parse), schema + zod.
  - Diff, tombstones, sanity checks, exports, fixtures, unit tests.
- [ ] **Phase 2: search engine**
  - Normalization, index builder (tiers), worker, scorer, ID lookup, golden test set, threshold tuning.
- [ ] **Phase 3: site shell and design system**
  - Tokens, light/dark themes, layout, header/footer, theme toggle.
  - About, How to search, Privacy, Data pages; 404; meta/OG; robots.txt; sitemap.
- [ ] **Phase 4: search UI**
  - Search box, results, match explanation and highlighting, filters, URL state, loading and empty states, live region, keyboard shortcuts.
  - CSV export of results, print stylesheet.
- [ ] **Phase 5: entity and change pages**
  - Entity pages, related-entity links, official-record links, tombstones (`noindex`).
  - Changes index, per-date pages, RSS feed.
- [ ] **Phase 6: automation**
  - Create the orphan `data` branch with the first snapshot.
  - `refresh.yml` (heartbeat, failure issue), `deploy.yml` (reusable), Dependabot.
  - Switch the Pages source to "GitHub Actions" and clear the leftover `gh_pages` `/docs` setting.
- [ ] **Phase 7: launch**
  - Full E2E + axe pass, Lighthouse check (performance, accessibility, SEO).
  - Merge `rewrite` → `master`, first production deploy, verify the live site.
  - Delete the `gh_pages` branch and remove the old Python/static code.
  - New README (with screenshot), CONTRIBUTING (adding a dataset).
  - Add GoatCounter once you've created the account.

The live site stays on its September 2025 data until Phase 7. Optionally, a quick interim fix can deploy fresh data with the old app, using a corrected workflow, before the rewrite starts.

## 12. Risks and open items

| Risk / item | Mitigation |
|---|---|
| Search index too large for a fast first search | Tiered loading; measured in Phase 0 with a fallback design |
| Astro build time or memory with ~20k pages (and growing with datasets) | Measured in Phase 0. Fallbacks: raise the Node heap, render entity pages in a custom loop, or move entity rendering into the pipeline. |
| OFAC changes its URL or XML format | zod validation + sanity checks block bad deploys; a failure issue alerts you; the last good site stays live |
| Scheduled job auto-disabled after 60 days of inactivity | Heartbeat commit to `data` |
| GitHub Pages limits (1 GB site, ~100 GB/month bandwidth, soft) | Well within limits now; monitor as datasets are added |
| Being mistaken for an official or affiliated source | Disclaimer on About and in the footer; "verify on the official source" link on every entity; no government branding |
| Delisted people staying in search engines | Tombstones carry no details, are `noindex`, and are excluded from the sitemap |
| Next dataset (UN, UK, EU, OFAC Consolidated …) | Out of scope for v1; CONTRIBUTING documents the adapter process. Each source's license or terms is checked before it is added. |
| Custom domain / repo rename to match the new name | Deferred; possible later without code changes (base path is configurable) |
