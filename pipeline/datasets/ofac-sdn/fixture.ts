// Assemble the hand-made fixture: fixtures/document.xml with entity fragments
// from fixtures/entities/ spliced in. Used by pnpm data:fixture and the tests.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FixtureVersion } from "../types.ts";

export const FIXTURES_DIR = fileURLToPath(new URL("./fixtures/", import.meta.url));

/** A complete Enhanced XML document around the given <entity> fragments. */
export async function assembleDocument(fragments: readonly string[], dataAsOf: string) {
  const template = await readFile(join(FIXTURES_DIR, "document.xml"), "utf8");
  return template
    .replace("{{dataAsOf}}", dataAsOf)
    .replace("<!-- ENTITIES -->", () => fragments.join(""));
}

/** A complete Enhanced XML document holding the named fragments from fixtures/entities/. */
export async function assembleFixture(entities: readonly string[], dataAsOf: string) {
  const fragments = await Promise.all(
    entities.map((name) => readFile(join(FIXTURES_DIR, "entities", `${name}.xml`), "utf8")),
  );
  return assembleDocument(fragments, dataAsOf);
}

interface VersionsFile {
  versions: { dataAsOf: string; entities: string[] }[];
}

export async function fixtureVersions(): Promise<FixtureVersion[]> {
  const file = JSON.parse(
    await readFile(join(FIXTURES_DIR, "versions.json"), "utf8"),
  ) as VersionsFile;
  return Promise.all(
    file.versions.map(async (v) => ({
      dataAsOf: v.dataAsOf,
      fileName: `SDN_ENHANCED-${v.dataAsOf}.XML`,
      content: await assembleFixture(v.entities, v.dataAsOf),
    })),
  );
}
