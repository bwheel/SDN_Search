import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ofacSdn } from "../../../pipeline/datasets/ofac-sdn/adapter.ts";
import { assembleDocument, assembleFixture } from "../../../pipeline/datasets/ofac-sdn/fixture.ts";
import { RefreshError, runRefresh } from "../../../pipeline/refresh.ts";
import {
  entitiesPath,
  readChangeLog,
  readEntities,
  readMeta,
  readTombstones,
} from "../../../pipeline/snapshot.ts";
import type { SourceMeta } from "../../../src/lib/schema.ts";
import { tempDir } from "../helpers.ts";

const V1 = ["person", "organization", "vessel", "delisted"];
const V2 = ["person-v2", "organization", "vessel", "added"];
/** The fixture is tiny, so every change is a large share of it. */
const LOOSE = { maxCountChangePct: 100, maxChangedPct: 100 };

async function writeSource(dir: string, name: string, xml: string) {
  const path = join(dir, name);
  await writeFile(path, xml);
  return path;
}

async function refresh(out: string, source: string, date: string, extra = {}) {
  return runRefresh({
    adapter: ofacSdn,
    outDir: out,
    source,
    sanity: LOOSE,
    now: () => new Date(`${date}T23:00:00Z`),
    ...extra,
  });
}

describe("runRefresh with local sources", () => {
  it("writes a baseline, then a diff with change log and tombstones", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const v1 = await writeSource(dir, "v1.xml", await assembleFixture(V1, "2026-11-27"));
    const v2 = await writeSource(dir, "v2.xml", await assembleFixture(V2, "2026-12-04"));

    const first = await refresh(out, v1, "2026-11-27");
    expect(first).toMatchObject({
      status: "baseline",
      dataAsOf: "2026-11-27",
      entityCount: 4,
      commitMessage: "ofac-sdn: baseline, data as of 2026-11-27 (4 entities)",
    });
    expect(await readTombstones(out, "ofac-sdn")).toEqual([]);

    const second = await refresh(out, v2, "2026-12-04");
    expect(second).toMatchObject({
      status: "updated",
      dataAsOf: "2026-12-04",
      previousDataAsOf: "2026-11-27",
      diff: { added: 1, removed: 1, modified: 1 },
      commitMessage: "ofac-sdn: data as of 2026-12-04 (+1 −1 ~1)",
    });
    expect(await readChangeLog(out, "2026-12-04")).toEqual({
      date: "2026-12-04",
      datasets: {
        "ofac-sdn": {
          dataAsOf: "2026-12-04",
          previousDataAsOf: "2026-11-27",
          added: [{ id: "ofac-sdn:1009", name: "NEW EXAMPLE HOLDINGS LIMITED" }],
          removed: [{ id: "ofac-sdn:1010", name: "FORMER EXAMPLE ENTERPRISES S.A." }],
          modified: [
            {
              id: "ofac-sdn:1001",
              name: "SAMPLE, Johnathan Quincy",
              fields: ["names", "addresses"],
            },
          ],
        },
      },
    });
    expect(await readTombstones(out, "ofac-sdn")).toEqual([
      { id: "ofac-sdn:1010", name: "FORMER EXAMPLE ENTERPRISES S.A.", removedOn: "2026-12-04" },
    ]);
    const meta = (await readMeta(out, "ofac-sdn")) as SourceMeta;
    expect(meta).toMatchObject({
      dataAsOf: "2026-12-04",
      entityCount: 4,
      kinds: { person: 1, organization: 2, vessel: 1, aircraft: 0 },
      fetchedAt: "2026-12-04T23:00:00.000Z",
    });
  });

  it("writes entities sorted by id, one per line", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const src = await writeSource(
      dir,
      "a.xml",
      await assembleFixture(["vessel", "added", "person"], "2026-11-27"),
    );
    await refresh(out, src, "2026-11-27");
    const lines = (await readFile(entitiesPath(out, "ofac-sdn"), "utf8")).trimEnd().split("\n");
    expect(lines.map((l) => JSON.parse(l).id)).toEqual([
      "ofac-sdn:1001",
      "ofac-sdn:1003",
      "ofac-sdn:1009",
    ]);
  });

  it("stops early when the source bytes have not changed", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const v1 = await writeSource(dir, "v1.xml", await assembleFixture(V1, "2026-11-27"));
    await refresh(out, v1, "2026-11-27");
    const again = await refresh(out, v1, "2026-11-28");
    expect(again.status).toBe("same-content");
    expect(again.dataAsOf).toBe("2026-11-27");
    expect(again.commitMessage).toBe("ofac-sdn: checked 2026-11-28, no change");
    expect((await readMeta(out, "ofac-sdn"))?.lastChecked).toBe("2026-11-28T23:00:00.000Z");
  });

  it("records only the check when the source reports no update", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const v1 = await writeSource(dir, "v1.xml", await assembleFixture(V1, "2026-11-27"));
    await refresh(out, v1, "2026-11-27");
    const before = await readMeta(out, "ofac-sdn");
    const checked = await runRefresh({
      adapter: {
        ...ofacSdn,
        checkForUpdate: async () => ({ changed: false, reason: "Last-Modified unchanged" }),
        fetch: async () => {
          throw new Error("must not download");
        },
      },
      outDir: out,
      now: () => new Date("2026-11-28T23:00:00Z"),
    });
    expect(checked).toMatchObject({
      status: "unchanged",
      dataAsOf: "2026-11-27",
      commitMessage: "ofac-sdn: checked 2026-11-28, no change",
    });
    expect(await readMeta(out, "ofac-sdn")).toEqual({
      ...before,
      lastChecked: "2026-11-28T23:00:00.000Z",
    });
  });

  it("records a republished source's new Last-Modified, with a commit message", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const v1 = await writeSource(dir, "v1.xml", await assembleFixture(V1, "2026-11-27"));
    await refresh(out, v1, "2026-11-27");
    const lastModified = "Mon, 30 Nov 2026 16:00:00 GMT";
    const { sha256, bytes } = (await readMeta(out, "ofac-sdn")) as SourceMeta;
    const republished = await runRefresh({
      adapter: {
        ...ofacSdn,
        checkForUpdate: async () => ({
          changed: true,
          lastModified,
          reason: "Last-Modified differs",
        }),
        fetch: async () => ({ path: v1, sha256, bytes, fetchedAt: "2026-11-30T23:00:00.000Z" }),
      },
      outDir: out,
      now: () => new Date("2026-11-30T23:00:00Z"),
    });
    expect(republished).toMatchObject({
      status: "same-content",
      dataAsOf: "2026-11-27",
      commitMessage: `ofac-sdn: data as of 2026-11-27 republished unchanged (Last-Modified ${lastModified})`,
    });
    expect(await readMeta(out, "ofac-sdn")).toMatchObject({
      lastModified,
      lastChecked: "2026-11-30T23:00:00.000Z",
    });
  });

  it("drops a tombstone when an entity is listed again", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    await refresh(
      out,
      await writeSource(dir, "1.xml", await assembleFixture(V1, "2026-11-27")),
      "2026-11-27",
    );
    await refresh(
      out,
      await writeSource(dir, "2.xml", await assembleFixture(V2, "2026-12-04")),
      "2026-12-04",
    );
    await refresh(
      out,
      await writeSource(dir, "3.xml", await assembleFixture(V1, "2026-12-11")),
      "2026-12-11",
    );
    expect(await readTombstones(out, "ofac-sdn")).toEqual([
      { id: "ofac-sdn:1009", name: "NEW EXAMPLE HOLDINGS LIMITED", removedOn: "2026-12-11" },
    ]);
  });

  it("merges two refreshes with the same dataAsOf into one change log", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    await refresh(
      out,
      await writeSource(dir, "1.xml", await assembleFixture(V1, "2026-11-27")),
      "2026-11-27",
    );
    await refresh(
      out,
      await writeSource(dir, "2.xml", await assembleFixture([...V1, "weak-alias"], "2026-12-04")),
      "2026-12-04",
    );
    await refresh(
      out,
      await writeSource(dir, "3.xml", await assembleFixture([...V2, "weak-alias"], "2026-12-04")),
      "2026-12-04",
    );
    const log = await readChangeLog(out, "2026-12-04");
    expect(log?.datasets["ofac-sdn"]).toMatchObject({
      previousDataAsOf: "2026-11-27",
      added: [{ id: "ofac-sdn:1006" }, { id: "ofac-sdn:1009" }],
      removed: [{ id: "ofac-sdn:1010" }],
      modified: [{ id: "ofac-sdn:1001" }],
    });
  });

  it("fails sanity checks without writing, unless forced", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    await refresh(
      out,
      await writeSource(dir, "1.xml", await assembleFixture(V1, "2026-12-04")),
      "2026-12-04",
    );
    const older = await writeSource(dir, "2.xml", await assembleFixture(V2, "2026-11-27"));

    const error = await refresh(out, older, "2026-12-05").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RefreshError);
    expect((error as RefreshError).summary.sanity?.checks).toContainEqual(
      expect.objectContaining({ name: "dataAsOf not older", ok: false }),
    );
    expect((await readMeta(out, "ofac-sdn"))?.dataAsOf).toBe("2026-12-04");

    const forced = await refresh(out, older, "2026-12-05", { force: true });
    expect(forced).toMatchObject({ status: "updated", forced: true });
    expect((await readMeta(out, "ofac-sdn"))?.dataAsOf).toBe("2026-11-27");
  });

  it("applies the default thresholds when none are overridden", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    await refresh(
      out,
      await writeSource(dir, "1.xml", await assembleFixture(V1, "2026-11-27")),
      "2026-11-27",
    );
    const v2 = await writeSource(dir, "2.xml", await assembleFixture(V2, "2026-12-04"));
    await expect(runRefresh({ adapter: ofacSdn, outDir: out, source: v2 })).rejects.toThrow(
      "sanity checks failed",
    );
  });

  it("reports every invalid entity and writes nothing", async () => {
    const dir = await tempDir();
    const out = join(dir, "snapshot");
    const noPrimary = `
      <entity id="77">
        <generalInfo><entityType>Entity</entityType></generalInfo>
        <names><name id="1"><isPrimary>false</isPrimary><aliasType>A.K.A.</aliasType>
          <translations><translation id="1"><formattedFullName>ALIAS ONLY</formattedFullName></translation></translations>
        </name></names>
      </entity>`;
    const src = await writeSource(
      dir,
      "bad.xml",
      await assembleDocument([noPrimary], "2026-11-27"),
    );
    const error = (await refresh(out, src, "2026-11-27").catch((e: unknown) => e)) as RefreshError;
    expect(error).toBeInstanceOf(RefreshError);
    expect(error.summary.validationFailures).toEqual([
      {
        id: "ofac-sdn:77",
        issues: [
          "name: Too small: expected string to have >=1 characters",
          "name: name must be a primary name",
        ],
      },
    ]);
    expect(await readEntities(out, "ofac-sdn")).toBeNull();
  });
});

describe("OFAC update check", () => {
  afterEach(() => vi.unstubAllGlobals());

  const prev = { lastModified: "Fri, 18 Dec 2026 16:32:24 GMT" } as SourceMeta;
  const headWith = (headers: Record<string, string>, status = 200) =>
    vi.fn(async () => new Response(null, { status, headers }));

  it("reports unchanged when Last-Modified matches", async () => {
    vi.stubGlobal("fetch", headWith({ "last-modified": prev.lastModified ?? "" }));
    await expect(ofacSdn.checkForUpdate(prev)).resolves.toMatchObject({ changed: false });
  });

  it("reports changed when Last-Modified differs, and returns the new value", async () => {
    const fetch = headWith({ "last-modified": "Sat, 19 Dec 2026 16:00:00 GMT" });
    vi.stubGlobal("fetch", fetch);
    await expect(ofacSdn.checkForUpdate(prev)).resolves.toMatchObject({
      changed: true,
      lastModified: "Sat, 19 Dec 2026 16:00:00 GMT",
    });
    expect(fetch).toHaveBeenCalledWith(
      ofacSdn.sourceUrl,
      expect.objectContaining({ method: "HEAD" }),
    );
  });

  it("reports changed when there is no previous snapshot or no header", async () => {
    vi.stubGlobal("fetch", headWith({}));
    await expect(ofacSdn.checkForUpdate(null)).resolves.toMatchObject({ changed: true });
    await expect(ofacSdn.checkForUpdate(prev)).resolves.toMatchObject({ changed: true });
  });

  it("reports changed (so the sha256 decides) when HEAD fails", async () => {
    vi.stubGlobal("fetch", headWith({}, 403));
    await expect(ofacSdn.checkForUpdate(prev)).resolves.toMatchObject({ changed: true });
  });
});
