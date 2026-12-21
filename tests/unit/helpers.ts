// Shared helpers for pipeline tests.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { assembleDocument, assembleFixture } from "../../pipeline/datasets/ofac-sdn/fixture.ts";
import { parseOfacXml } from "../../pipeline/datasets/ofac-sdn/parse.ts";
import type { ParseInfo } from "../../pipeline/datasets/types.ts";
import type { Entity } from "../../src/lib/schema.ts";

/** Split a string into small chunks, so parsing is exercised across chunk boundaries. */
export function* chunked(text: string, size = 97): Generator<string> {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

export async function parseXml(xml: string): Promise<{ entities: Entity[]; info: ParseInfo }> {
  const result = parseOfacXml(chunked(xml));
  const entities: Entity[] = [];
  for await (const e of result.entities) entities.push(e);
  return { entities, info: result.info() };
}

/** Parse named fixture fragments (fixtures/entities/<name>.xml). */
export async function parseFixture(names: string[], dataAsOf = "2026-11-27") {
  return parseXml(await assembleFixture(names, dataAsOf));
}

/** Parse inline <entity> fragments inside the fixture document. */
export async function parseFragments(fragments: string[], dataAsOf = "2026-11-27") {
  return parseXml(await assembleDocument(fragments, dataAsOf));
}

/** Parse a single fixture and return its only entity. */
export async function fixtureEntity(name: string): Promise<Entity> {
  const { entities } = await parseFixture([name]);
  const [entity] = entities;
  if (!entity || entities.length !== 1) throw new Error(`expected one entity in ${name}`);
  return entity;
}

/** A fresh temp directory, removed after the test. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sss-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
