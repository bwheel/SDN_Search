# Design

Why Sanctions Search works the way it does: the decisions, the evidence behind
them, and the known limits. The [README](../README.md) covers setup, commands and
workflows, and [CONTRIBUTING](../CONTRIBUTING.md) covers adding a list. Reasons that
belong to one piece of code are comments in that code.

Measurements are from December 2026 on a Ryzen 5 5600X with headless Chromium,
using the OFAC SDN list of 2026-12-18 (19,635 entries), unless noted.

## Goals

1. Search sanctions lists quickly and easily, free of charge.
2. Host and refresh the site for free.
3. Give every entry a page to share, and the whole list as a download.
4. Never learn what anyone searches for.
5. Meet WCAG 2.2 AA in light and dark themes.
6. Take more lists later without a redesign.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Where search runs | In the browser, in a Web Worker, on a prebuilt index | Searches never leave the device, there is no server to pay for, and typing never stutters |
| Search state | URL fragment (`/#q=…`), not `?q=…` | Browsers never send the fragment. Opening, reloading or sharing a `?q=` link would send the search to GitHub Pages, which may log it. Old `?q=` links are moved into the fragment. |
| Third parties | No CDNs, fonts or scripts from elsewhere | Keeps the privacy promise simple and true |
| Analytics | GoatCounter, page path only, from our own inline script; off until a site code is set | `count.js` would be a third-party script and sends more (`src/lib/analytics.ts`) |
| Source | OFAC's "Enhanced" XML | It has native-script names, structured addresses, documents and relationships; the old `sdn.csv` address only redirects to the same service |
| Entry pages | Pre-rendered at `/entity/<dataset>/<source-id>/`, indexed by search engines | They work without JavaScript. The dataset prefix keeps ids unique across lists. |
| Removed entries | A tombstone at the same address: name, removal date, links to the changes. `noindex`, not in the sitemap | Links keep working, but delisted people's names drift out of search engines |
| Change pages | Indexed, although they name removed entries | They are the public record of what changed |
| Official record | Every live entry links to the publisher's own page | This is an unofficial copy; a match must be verified at the source |
| Entries' websites and emails | Plain text, never links | Do not send visitors to a sanctioned party's site |
| Relationships | Shown in both directions | OFAC records 9,325 of 9,365 on one side only, so an owner's page would not show what it owns |
| Snapshots | On an orphan `data` branch, one entity per line | Readable diffs and a full history, without mixing data into the code's history |
| Daily check | Every successful check is committed and deployed, even with no new data | The site shows when each list was last checked. The commit also stops GitHub disabling the schedule after 60 days without activity. |
| Schedule wording | "Every day", with no time | The first scheduled runs started about four hours after the cron time |
| CSV files | UTF-8 without a byte-order mark, CRLF | A BOM trips up scripts; the Data page explains how to import the files into Excel |
| Open Graph image | One for the whole site | One per entry would mean about 20,000 images for little benefit |
| Look | Calm, neutral, one accent, system fonts, no CSS framework | Reads like a reference work, downloads no fonts, and shows every script the device has fonts for |

## Data pipeline

`pipeline/refresh.ts` runs once per list:

1. **Check** with a `HEAD` request. If nothing changed, record `lastChecked` and stop.
2. **Fetch** to disk. If the SHA-256 matches the last one, record the check and stop.
3. **Parse** as a stream, to keep memory flat on a 111 MB file.
4. **Validate** every entity with zod. Any error fails the refresh.
5. **Sanity checks** against a broken or truncated source (thresholds in
   `pipeline/sanity.ts`). A manual run with `force` overrides them.
6. **Diff** against the previous snapshot; write the change log and tombstones. An
   entry that is listed again loses its tombstone.

`refresh.yml` then commits to `data` and calls `deploy.yml` directly, because pushes
made with `GITHUB_TOKEN` start no other workflow. If a refresh fails, nothing is
committed. If the refresh or the deploy fails, the live site stays as it was and a
`refresh-failure` issue opens; it closes after the next success.

- **The first snapshot of a list is a baseline** with no change log. Otherwise the
  first update would list every entry as added.
- **Two updates with the same "data as of" date** are merged into one change log.
- **The raw source is not committed.** `meta.json` records its SHA-256 and
  `Last-Modified`, so a snapshot can be traced to its source.
- **Unknown source fields become facts and a warning,** so a new OFAC field never
  fails a refresh.
- **`force` on unchanged data** still commits and redeploys: it is the manual
  "rebuild from fresh" button.

The snapshot layout is described in `pipeline/snapshot.ts`, the entity schema in
`src/lib/schema.ts`, and the downloads in `src/lib/downloads.ts`. The build stops if
the downloads or the search index were made from a different snapshot than the pages.

### Quirks of the OFAC data

- 6 relationships point at entries that are not on the list; the site shows plain text.
- 1,173 entries have no country, so the country filter cannot find them.
- 3,206 addresses have neither parts nor a country, and are dropped.
- 341 identity documents are marked not valid. OFAC does not say what that means.
- False and former vessel flags do not add a country.

## Search

- **Normalize** the query and the names the same way (`src/lib/normalize.ts`).
  Punctuation can never cause an error. Non-Latin text also gets an ASCII reading.
- **Retrieve** up to 300 candidates per field with MiniSearch: prefix and fuzzy.
- **Score** each from 0 to 100 (`src/lib/score.ts`). Word order does not matter,
  common words count for less, and weak aliases and transliterated matches lose points.
- **ID numbers** match exactly, ignoring spaces and punctuation. IDs under 4
  characters are not looked up, or the word `al` would match an ID `AL`; 155
  identifiers, mostly aircraft construction numbers, can be found only by name.
- **Explain** each result: what matched, where, and how strongly.

### Two loading tiers

Names load first, so searching can start; ID numbers, addresses and remarks follow in
the background. The budget for the first tier is about 3 MB gzipped.

| | Gzipped | Ready on a desktop | Ready on Slow 4G |
|---|---|---|---|
| Tier 1: names and result summaries | 2.33 MB | 0.3 s | about 13 s |
| Tier 2: IDs, addresses, remarks | 1.54 MB | 0.5 s | about 21 s |

Queries take 2.8 ms (median) and 10 ms (95th percentile) on a desktop, and about 12
and 42 ms with a 4× slower CPU.

The wait on slow networks is nearly all download. The next saving would be to move the
alias display names in `summary.json` to tier 2.

### Why the default minimum score is 80

Measured with the 139 golden queries in `tests/golden/queries.ts`:

| Minimum score | Expected matches found | Results that are right | No-match queries with a hit |
|---|---|---|---|
| 70 | 99.2 % | 55.2 % | 1 of 12 |
| 75 | 99.2 % | 83.6 % | 0 of 12 |
| **80** | **99.2 %** | **95.5 %** | **0 of 12** |
| 85 | 93.0 % | 97.5 % | 0 of 12 |
| 90 | 86.7 % | 100 % | 0 of 12 |

The weights were tuned on these same queries, so they may be fitted to them: add fresh
queries when changing the scoring. CI fails below 97 % found or 90 % right.

### Known limits

- **Korean names.** Transliteration gives Revised Romanization, but the list uses
  McCune-Reischauer: `김정은` misses `KIM, Jong Un`. One-syllable words also make
  near-misses look close; at 80, all 6 false positives are short Korean names.
- **Arabic** transliterates to consonants only (`بشار` → `bshr`).
- **Kanji** are read as Chinese pinyin.

## Size and speed

GitHub Pages allows 1 GB per site and about 100 GB of traffic a month.

| | Measured on the GitHub runner |
|---|---|
| Whole site | 278.8 MB, 19,676 files, 27.9 % of the limit |
| The OFAC list alone | 222.8 MB of pages and 40.0 MB of downloads |
| Astro build | 14–16 s, about 540 MB peak memory |
| Full deploy | about 2 minutes |

**There is room for about two more lists this large.** `deploy.yml` reports the size,
warns at 75 % and fails above 100 %. Before adding a much bigger list, save space by:

1. shrinking the frame every page repeats (7.2 KB of a median 11.3 KB entry page);
2. serving downloads from a release instead of the site;
3. not building entry pages for some lists.

A simulated update with 1,511 added, 800 removed and 4,532 changed entries gave a
change page of 1.27 MB (124 KB gzipped), which loaded in 1.3 s on Slow 4G.

At launch, Lighthouse gave 100 in all four categories to every page tested, on mobile
and desktop, and axe found no violations in either theme.

## Outside the code

- **GitHub Pages** deploys from Actions, and the `github-pages` environment accepts
  only `master`.
- **Issues** must stay on, with the `refresh-failure` label, for failure reports.
- **`data` has no branch protection.** Adding it would need an exception for GitHub
  Actions, which pushes there daily.
- **Biome skips Markdown**, so prose stays as written. TypeScript 7 and newer
  `@types/node` majors are held back in `.github/dependabot.yml`.

## Not done yet

A better URL comes first. After that: [search engines](../plans/search-engines.md),
[page counts](../plans/goatcounter.md) and
[Dependabot security](../plans/dependabot-security.md).

## History

The site was rewritten in December 2026. The full plan, with the results of every
phase, is `PLAN.md` at the git tag
[`rewrite-plan`](https://github.com/bwheel/SDN_Search/blob/rewrite-plan/PLAN.md).
