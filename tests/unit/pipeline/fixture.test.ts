import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ofacSdn } from "../../../pipeline/datasets/ofac-sdn/adapter.ts";
import { buildFixture } from "../../../pipeline/fixture.ts";
import { resolveSnapshotDir } from "../../../pipeline/paths.ts";
import { tempDir } from "../helpers.ts";

async function snapshotFiles(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[relative(root, path)] = await readFile(path, "utf8");
  }
  return out;
}

describe("pnpm data:fixture", () => {
  it("builds the §5.3 layout, with a change log and a tombstone", async () => {
    const dir = await tempDir();
    const summaries = await buildFixture(dir, [ofacSdn]);
    expect(summaries.map((s) => s.status)).toEqual(["baseline", "updated"]);
    expect(Object.keys(await snapshotFiles(dir)).sort()).toEqual([
      "changes/2026-12-04.json",
      "datasets/ofac-sdn/entities.ndjson",
      "datasets/ofac-sdn/meta.json",
      "datasets/ofac-sdn/tombstones.json",
    ]);
  });

  it("is deterministic", async () => {
    const a = await tempDir();
    const b = await tempDir();
    await buildFixture(a, [ofacSdn]);
    await buildFixture(b, [ofacSdn]);
    expect(await snapshotFiles(a)).toEqual(await snapshotFiles(b));
  });
});

describe("resolveSnapshotDir", () => {
  it("prefers $SSS_DATA_DIR", () => {
    expect(resolveSnapshotDir({ SSS_DATA_DIR: "/somewhere" })).toBe("/somewhere");
  });
});
