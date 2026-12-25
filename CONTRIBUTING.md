# Contributing

Thanks for helping. Bug reports, search results that look wrong, and pull
requests are all welcome. For anything large, open an issue first so we can
agree on the approach.

Set up the project as the [README](README.md#development) describes. Before you
open a pull request, run:

```sh
pnpm check        # Biome lint and format, strict TypeScript
pnpm test         # unit tests (and the golden search tests, with real data)
pnpm test:e2e     # on a fixture build; see the README
```

CI runs the same checks. Please keep these rules:

- **Never commit generated data** (raw source files, snapshots, exports, the
  search index) to a code branch. Snapshots live only on the `data` branch, and
  only `refresh.yml` writes them.
- **Searches never leave the browser.** No change may send a query, a result or
  a filter anywhere, or load third-party scripts, fonts or styles.
- **Accessibility** (WCAG 2.2 AA) is tested with axe in both themes; new pages
  and states need to pass it too.
- Biome does not format Markdown, on purpose. Wrap prose by hand.

## Adding a dataset

The pipeline and the site loop over a registry of dataset adapters, so another
sanctions list (UN, UK, EU, OFAC Consolidated …) is mostly one new folder. The
running example is the OFAC SDN adapter in `pipeline/datasets/ofac-sdn/`.

### 1. Check the source first

- **License or terms of use.** The data must be free to republish, with any
  required attribution. Note the license and its URL; they go on the Data page.
- **A stable, machine-readable URL** that can be fetched without an account.
- **Cheap change detection** if possible: `Last-Modified` or `ETag` on a `HEAD`
  request, so the daily refresh can stop without downloading the file.
- **A "data as of" date** in the file, or a reliable way to work one out.
- **Stable entity ids**, ideally the same ones the publisher's own website uses,
  so each entry can link to its official record.
- **Size.** The OFAC SDN list makes about 263 MB of site (entity pages plus
  downloads), and GitHub Pages allows 1 GB in all. `deploy.yml` prints a size
  report per list, warns at 75 % and fails above 100 %. A list of similar size
  fits; a much bigger one needs a plan first (see
  [Size and speed](docs/design.md#size-and-speed)).

### 2. Write the adapter

Create `pipeline/datasets/<id>/adapter.ts`, where `<id>` is short, lowercase and
permanent, because it is part of every entity's id (`<id>:<sourceId>`) and URL
(`/entity/<id>/<sourceId>/`). Implement `DatasetAdapter` from
`pipeline/datasets/types.ts`:

| Member | What it does |
|---|---|
| `id`, `title` | Dataset id and full name, e.g. `"ofac-sdn"`, `"OFAC Specially Designated Nationals (SDN) List"` |
| `publisher`, `license`, `sourceUrl` | Shown on the Data pages and in the downloads' `meta.json` |
| `officialRecordUrl(sourceId)`, `officialRecordName?` | The publisher's page for one entry, and what to call that site on the button |
| `checkForUpdate(prev)` | A cheap check against the previous `meta.json`. Return `changed: false` only when you are sure nothing changed. |
| `fetch(dir)` | Stream the source to a file in `dir`; return its sha256, size, `Last-Modified` and `ETag`. `pipeline/lib/http.ts` has `fetchWithRetry` and `downloadToFile`. |
| `parse(raw)` | A **streaming** parse into `Entity` objects (`src/lib/schema.ts`), plus `info()` with `dataAsOf`, element counts and warnings. Do not load the whole file into memory. |
| `fixture?()` | The versions of a small hand-made fixture (step 3) |
| `sanity?` | Overrides of the sanity thresholds in `pipeline/sanity.ts`, if this list legitimately changes more than 3 % in a day |

Mapping the source onto the common schema:

- `kind` is one of `person`, `organization`, `vessel`, `aircraft`.
- `name` must be one of the `primary` names. Aliases are `aka`, `fka` or `nka`;
  set `weak` for low-quality aliases and `script` (ISO 15924: `Latn`, `Cyrl`,
  `Arab` …) on every name, so non-Latin names get transliterated for search.
- `countries` are ISO 3166 codes, sorted and unique. Use `toCountryCode()` from
  `src/lib/countries.ts`; add aliases there for labels it does not know, rather
  than mapping countries inside the adapter.
- `identifiers` carry `numberNormalized` from `normalizeIdentifier()`
  (`src/lib/normalize.ts`) for exact ID search.
- `facts` use readable English types ("Birth date", "Vessel flag"). Keep unknown
  source fields as facts and report them as warnings, so a new field in the
  source never fails a refresh.
- `relationships` point at other entries' ids; the site shows targets that are
  not on the list as plain text.

Every entity is validated with zod, and any parse or validation error fails the
refresh, so the live site keeps its last good data.

### 3. Add a fixture

The fixture is a small, **made-up** version of the source that CI and the
end-to-end tests build the site from. Never use real entries. Put it in
`pipeline/datasets/<id>/fixtures/` with at least two versions, so the fixture
has a change log and a tombstone. Cover each entity kind and the edge cases:
native-script names, weak aliases, date ranges, missing fields, an entry added
and an entry removed between versions. `pnpm data:fixture` builds the snapshot
by refreshing from each version in turn; see the OFAC fixture's
`versions.json`.

### 4. Register it and fill in the site's names for it

- Add the adapter to `adapters` in `pipeline/datasets/registry.ts`.
- Add a short title (like "OFAC SDN") to `SHORT_TITLES` in `src/lib/site-data.ts`.
  It is used in the footer, the change pages, the feed and the entity pages.
- Name the new publisher in the disclaimers, which today mention only OFAC:
  `src/components/SiteFooter.astro` and `src/pages/about.astro`.
- If the list has its own programs, sanction types or fields worth explaining,
  add them to the How to search and About pages.

Downloads, the Data pages, the search index, filters, entity pages, the change
pages, the RSS feed, the sitemap, the refresh and the deploy all pick the new
list up from the registry.

### 5. Test it

- **Unit tests** for the parser and mappings, against the fixture, in
  `tests/unit/pipeline/`.
- **A real refresh:** `pnpm data:refresh --dataset <id>` into a scratch folder
  (`--out`), then `pnpm data:export`, `pnpm index:build` and `pnpm build` with
  `SSS_DATA_DIR` pointing at it. Check the counts in the refresh report against
  the source, look through a sample of entity pages, and search for a few
  entries you know are on the list.
- **Golden search tests** (`tests/golden/queries.ts`): add queries for the new
  list, especially its own spellings and scripts, and run `pnpm golden`.
  Recall must stay at or above 97 % and precision at or above 90 % at the
  default threshold of 80.
- `pnpm check`, `pnpm test`, and `pnpm test:e2e` on a fixture build.

### 6. The first refresh

The first refresh of a new list writes a **baseline**: its snapshot, with no
change log (otherwise the first update would list every entry as added). After
the pull request is merged, run `gh workflow run refresh.yml` (or wait for the
daily run). Later refreshes diff against the baseline as usual.
