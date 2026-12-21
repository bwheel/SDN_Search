// Small HTTP helpers for adapters: retries, and streaming a download to disk
// while hashing it.

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

/** Generic client name: no personal details go to outside services. */
export const USER_AGENT = "super-sanctions-search-pipeline";

const RETRIES = 3;

/** fetch() with a timeout and retries on network errors and 5xx responses. */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  timeoutMs = 120_000,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        ...init,
        headers: { "user-agent": USER_AGENT, ...init.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status < 500 || attempt === RETRIES) return res;
      lastError = new Error(`${init.method ?? "GET"} ${url}: HTTP ${res.status}`);
      await res.body?.cancel();
    } catch (error) {
      lastError = error;
      if (attempt === RETRIES) break;
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw lastError;
}

export interface Download {
  sha256: string;
  bytes: number;
  lastModified?: string;
  etag?: string;
}

/**
 * GET `url` into `path`, hashing as it streams. Writes to `path.part` and
 * renames on success, so a failed download never leaves a partial file.
 */
export async function downloadToFile(url: string, path: string): Promise<Download> {
  // The body is streamed, so allow a long time for the whole transfer.
  const res = await fetchWithRetry(url, {}, 30 * 60_000);
  if (!res.ok || !res.body) throw new Error(`GET ${url}: HTTP ${res.status}`);
  await mkdir(dirname(path), { recursive: true });
  const part = `${path}.part`;
  const hash = createHash("sha256");
  let bytes = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, done) {
      hash.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  try {
    // DOM and Node typings of ReadableStream differ; they are the same object at runtime.
    const body = res.body as unknown as NodeReadableStream<Uint8Array>;
    await pipeline(Readable.fromWeb(body), tap, createWriteStream(part));
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
  await rename(part, path);
  const out: Download = { sha256: hash.digest("hex"), bytes };
  const lastModified = res.headers.get("last-modified");
  if (lastModified) out.lastModified = lastModified;
  const etag = res.headers.get("etag");
  if (etag) out.etag = etag;
  return out;
}
