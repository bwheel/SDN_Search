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

  it("adds 60 generated entries to both versions, so none appear in the change log", async () => {
    const dir = await tempDir();
    await buildFixture(dir, [ofacSdn]);
    const files = await snapshotFiles(dir);
    const lines = (files["datasets/ofac-sdn/entities.ndjson"] ?? "").trim().split("\n");
    const fleet = lines
      .map((l) => JSON.parse(l))
      .filter((e) => e.name.startsWith("CRESTLINE FLEET"));
    expect(lines).toHaveLength(69);
    expect(fleet).toHaveLength(60);
    expect(fleet[0]).toMatchObject({ id: "ofac-sdn:2001", name: "CRESTLINE FLEET 01 LIMITED" });
    expect(fleet[59]).toMatchObject({ id: "ofac-sdn:2060", name: "CRESTLINE FLEET 60 LIMITED" });
    expect(files["changes/2026-12-04.json"]).not.toContain("CRESTLINE");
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
