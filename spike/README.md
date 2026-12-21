# spike/ — Phase 0 throwaway code

**Not production code.** This folder holds the Phase 0 spike that measured
whether the tiered search index and the ~20k-page Astro build fit their
budgets. The results are in PLAN.md, "Phase 0 results". Later phases may
promote pieces (parser → `pipeline/datasets/ofac-sdn/`, index builder →
`pipeline/build-index.ts`, normalizer → `src/lib/normalize.ts`) and then delete
this folder.

All inputs and outputs live in the gitignored `data/` folder.

| File | What it does |
|---|---|
| `fetch` (manual) | `curl -L -o data/raw/SDN_ENHANCED.XML <URL from PLAN.md §3>` |
| `parse.ts` | Streaming saxes parser → `data/spike/entities.ndjson` |
| `normalize.ts` | Prototype of the §6 normalization |
| `build-index.ts` | Tier-1 (names MiniSearch + summary) and tier-2 (IDs, places) index → `data/spike/index/`, prints raw / gzip / brotli sizes |
| `bench-worker.ts` + `bench/` | Loads tier 1 in a Web Worker in headless Chromium (gzip-served), times download, deserialize and a query set; desktop and Lighthouse-mobile profiles |
| `build-pages.ts` + `site/` | Standalone Astro root that renders one placeholder page per entity; reports wall time and peak RSS via `/usr/bin/time -v` |

## Reproduce

```sh
mkdir -p data/raw
curl -sSfL -o data/raw/SDN_ENHANCED.XML \
  https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ENHANCED.XML
pnpm spike:parse
pnpm spike:index
pnpm spike:bench                       # needs: pnpm exec playwright install chromium
pnpm spike:pages --cores 0-3           # 4 cores ≈ a GitHub-hosted runner
```
