// Where the pipeline reads and writes. Everything under data/ is gitignored.
//
//   data/live/      snapshot built from live data (pnpm data:refresh)
//   data/fixture/   snapshot built from the committed fixture (pnpm data:fixture)
//   data/raw/<id>/  downloaded source files
//   data/exports/   downloads built from a snapshot (pnpm data:export)
//
// A snapshot directory has the layout of the `data` branch (see snapshot.ts).
// Locally, data/live is a worktree of that branch:
//   git worktree add data/live data
// The workflows check the branch out there too (refresh.yml, deploy.yml).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
export const DATA_DIR = join(REPO_ROOT, "data");
export const LIVE_DIR = join(DATA_DIR, "live");
export const FIXTURE_DIR = join(DATA_DIR, "fixture");
export const RAW_DIR = join(DATA_DIR, "raw");
export const EXPORTS_DIR = join(DATA_DIR, "exports");

/**
 * The snapshot the build should use: $SSS_DATA_DIR if set, else data/live if
 * a refresh has run, else data/fixture.
 *
 * `dataDir` defaults to this repo's data/. The Astro build passes its own,
 * because Vite bundles this module elsewhere and REPO_ROOT would be wrong.
 */
export function resolveSnapshotDir(
  env: NodeJS.ProcessEnv = process.env,
  dataDir: string = DATA_DIR,
): string {
  if (env.SSS_DATA_DIR) return env.SSS_DATA_DIR;
  const live = join(dataDir, "live");
  return existsSync(join(live, "datasets")) ? live : join(dataDir, "fixture");
}
