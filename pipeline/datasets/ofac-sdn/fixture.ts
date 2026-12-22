// Assemble the hand-made fixture: fixtures/document.xml with entity fragments
// from fixtures/entities/ spliced in. Used by pnpm data:fixture and the tests.
// A version may also repeat one fragment many times with numbered ids, for
// tests that need more entries than are worth writing by hand.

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

/** Numbered copies of one fragment: {{id}} → firstId, firstId + 1 …; {{n}} → 01, 02 … */
export interface RepeatSpec {
  fragment: string;
  count: number;
  firstId: number;
}

export async function repeatFragment(spec: RepeatSpec): Promise<string[]> {
  const template = await readFile(join(FIXTURES_DIR, "entities", `${spec.fragment}.xml`), "utf8");
  const width = String(spec.count).length;
  return Array.from({ length: spec.count }, (_, i) =>
    template
      .replaceAll("{{id}}", String(spec.firstId + i))
      .replaceAll("{{n}}", String(i + 1).padStart(width, "0")),
  );
}

interface VersionsFile {
  versions: { dataAsOf: string; entities: string[]; repeat?: RepeatSpec[] }[];
}

export async function fixtureVersions(): Promise<FixtureVersion[]> {
  const file = JSON.parse(
    await readFile(join(FIXTURES_DIR, "versions.json"), "utf8"),
  ) as VersionsFile;
  return Promise.all(
    file.versions.map(async (v) => {
      const named = await Promise.all(
        v.entities.map((name) => readFile(join(FIXTURES_DIR, "entities", `${name}.xml`), "utf8")),
      );
      const repeated = await Promise.all((v.repeat ?? []).map(repeatFragment));
      return {
        dataAsOf: v.dataAsOf,
        fileName: `SDN_ENHANCED-${v.dataAsOf}.XML`,
        content: await assembleDocument([...named, ...repeated.flat()], v.dataAsOf),
      };
    }),
  );
}
