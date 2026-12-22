# Super Sanctions Search

A free, private search of sanctions lists, starting with the US Treasury's
[OFAC Specially Designated Nationals (SDN) List](https://ofac.treasury.gov/specially-designated-nationals-and-blocked-persons-list-sdn-human-readable-lists).
The data is refreshed every day.

**https://bwheel.github.io/SDN_Search/**

![The search page: a search for "rosnfet oil", with a typo, finds OPEN JOINT-STOCK COMPANY ROSNEFT OIL COMPANY with a score of 89 and the matching alias highlighted](docs/screenshot.png)

- **Fuzzy, scored matching.** It tolerates typos, word order, transliteration
  variants and punctuation (`al-qaida`, `O'Brien`). Each result has a score from
  0 to 100 and shows which name, alias, ID number, address or remark matched.
- **Names in any script.** Cyrillic, Arabic, Chinese and other native-script
  names are searchable, as are their Latin transliterations.
- **ID numbers.** Passport, IMO, aircraft serial, wallet and SWIFT/BIC numbers
  are matched exactly, with spaces and dashes ignored.
- **Filters** by type, program and country, and an adjustable minimum score.
  The search lives in the page address, so you can bookmark and share it.
- **A page for every entry** with all of its details, related entries, its
  history and a link to the official record.
- **Changes**: what was added, removed or changed in each update, with an RSS feed.
- **Downloads**: the whole list as JSON and CSV, with a field reference.
- **Export and print** search results as CSV or a printed record.
- **Accessible** (WCAG 2.2 AA), with light and dark themes. Content pages work without JavaScript.

**Private by design.** The search runs entirely in your browser: it downloads an
index once and matches against it on your device. Searches are kept after the
`#` in the address, which browsers never send to a server, so they are never sent
anywhere, even when a link is shared. See the site's
[Privacy page](https://bwheel.github.io/SDN_Search/privacy/).

> **Disclaimer.** This is an independent project, not affiliated with OFAC, the
> U.S. Treasury or any government. It is not legal advice. Always verify a
> possible match on the official source.

## How it works

```
 OFAC "Enhanced" XML ──► refresh.yml (daily, 23:05 UTC)
                           check → fetch → parse → validate → sanity checks → diff
                           └─► commit the snapshot to the `data` branch
                                    │
                                    ▼
                         deploy.yml: code (master) + snapshot (data)
                           exports → search index → Astro build (~20k pages)
                           → smoke test → GitHub Pages
                                    │
                                    ▼
 Browser: static pages + a search page whose Web Worker loads the prebuilt index
```

- **`master`** holds the code. **`data`** (an orphan branch) holds the normalized
  snapshots and the change logs; nothing generated is committed to `master`.
- The refresh rebuilds and deploys only when the publisher's data has changed.
  If the source fails to parse, fails validation or changes suspiciously much,
  nothing is deployed, the live site keeps the last good data, and an issue
  labelled `refresh-failure` is opened.
- Everything is TypeScript: a streaming data pipeline (`pipeline/`) and an
  [Astro](https://astro.build/) static site (`src/`), sharing one schema.

[PLAN.md](PLAN.md) holds the design, the decisions behind it and the
measurements from each phase of the rewrite.

## Development

You need **Node 26** and **pnpm 12**. The exact versions are pinned in
`.tool-versions` (for [asdf](https://asdf-vm.com/) or mise); `.nvmrc` names the
Node major version.

```sh
pnpm install
pnpm exec playwright install chromium   # for the end-to-end tests
```

**With the small, made-up fixture** (fast and offline; this is what CI and the
end-to-end tests use):

```sh
pnpm data:fixture                                          # snapshot → data/fixture/
pnpm data:export --data-dir data/fixture --out data/fixture-exports
pnpm index:build --data-dir data/fixture --out data/fixture-index
export SSS_DATA_DIR=data/fixture SSS_EXPORTS_DIR=data/fixture-exports SSS_INDEX_DIR=data/fixture-index
pnpm dev                                                   # or: pnpm build && pnpm test:e2e
```

**With the real list:**

```sh
pnpm data:refresh       # download and parse the OFAC file → data/live/ (about 10 s)
pnpm data:export        # JSON and CSV downloads → data/exports/
pnpm index:build        # search index → data/index/
pnpm dev                # or: pnpm build && pnpm preview
```

To build from the published snapshots instead of downloading, check out the
`data` branch as `data/live`: `git worktree add data/live data`.

Everything under `data/` is local and gitignored. The site is built from
`$SSS_DATA_DIR`, else `data/live/` if it exists, else `data/fixture/`; the
downloads come from `$SSS_EXPORTS_DIR` (default `data/exports/`) and the index
from `$SSS_INDEX_DIR` (default `data/index/`). The build stops with a clear
message if the downloads or the index are missing or were made from a different
snapshot.

### Commands

| Command | Does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm preview` | Astro dev server, production build to `dist/`, preview of the build |
| `pnpm data:fixture` | Builds the fixture snapshot from `pipeline/datasets/*/fixtures/` |
| `pnpm data:refresh` | Fetches the live data (`--force` overrides the sanity checks) |
| `pnpm data:export` | Writes the JSON/CSV downloads (`--data-dir`, `--out`) |
| `pnpm index:build` | Builds the search index (`--data-dir`, `--out`) |
| `pnpm check` | Biome lint and format check, and `astro check` (strict TypeScript) |
| `pnpm format` | Applies Biome's fixes |
| `pnpm test` | Unit tests (Vitest), plus the golden search tests when real data is present |
| `pnpm test:e2e` | Playwright + axe on a built site, light and dark themes |
| `pnpm test:smoke` | The smoke test the deploy runs, for any snapshot |
| `pnpm golden` | Recall and precision report for the golden search queries |
| `pnpm bench:search` / `bench:page` / `bench:pages` | Search speed, time to first result, page weight |

### Workflows

| Workflow | When | What |
|---|---|---|
| `ci.yml` | pull requests, pushes to `master` | Lint, typecheck, unit tests, golden tests against the `data` branch, fixture build, Playwright + axe, smoke test |
| `refresh.yml` | daily at 23:05 UTC, or by hand (`force` input) | Refresh, commit to `data`, deploy if the data changed; open or close a `refresh-failure` issue |
| `deploy.yml` | pushes to `master`, called by the refresh, or by hand | Build the full site from `master` + `data`, report its size, smoke-test it, deploy to GitHub Pages |

To redeploy from fresh data by hand: `gh workflow run refresh.yml -f force=true`.

### Layout

```
pipeline/            data pipeline: refresh, diff, sanity checks, exports, search index
  datasets/          one adapter per dataset, plus the registry
  ci/                helpers for the workflows
src/                 the Astro site
  lib/               schema, normalization, scoring, countries (shared with the pipeline)
  search/            search engine, Web Worker, client, and the search page UI
  pages/ components/ layouts/ styles/
tests/               unit/, e2e/ (Playwright + axe), golden/, smoke/, bench/
public/              icons and the Open Graph image (scripts/render-images.ts)
```

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
explains how to add another sanctions list.

## License

The code is [MIT](LICENSE). The OFAC data is a U.S. Government work in the
public domain.
