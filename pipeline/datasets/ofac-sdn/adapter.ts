// OFAC Specially Designated Nationals (SDN) list, from the Sanctions List
// Service "Enhanced" XML export.

import { join } from "node:path";
import { downloadToFile, fetchWithRetry } from "../../lib/http.ts";
import type { DatasetAdapter, RawSource, UpdateCheck } from "../types.ts";
import { fixtureVersions } from "./fixture.ts";
import { DATASET_ID, parseOfacFile } from "./parse.ts";

const SOURCE_URL =
  "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ENHANCED.XML";

export const ofacSdn: DatasetAdapter = {
  id: DATASET_ID,
  title: "OFAC Specially Designated Nationals (SDN) List",
  publisher: {
    name: "Office of Foreign Assets Control (OFAC), U.S. Department of the Treasury",
    url: "https://ofac.treasury.gov/",
  },
  license: {
    name: "Public domain (U.S. Government work)",
    url: "https://www.usa.gov/government-copyright",
    attribution: "Source: OFAC Sanctions List Service. Not affiliated with OFAC.",
  },
  sourceUrl: SOURCE_URL,

  officialRecordName: "OFAC Sanctions List Search",
  officialRecordUrl(sourceId) {
    return `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${encodeURIComponent(sourceId)}`;
  },

  // The export endpoint answers HEAD with Last-Modified. Comparing it with the
  // value stored last time avoids downloading 111 MB when nothing changed. If
  // HEAD fails or gives no date, report "changed": fetch() then compares
  // sha256, so the worst case is one unnecessary download. Store the value HEAD
  // gives: the download is redirected, and its Last-Modified is seconds off.
  async checkForUpdate(prev): Promise<UpdateCheck> {
    let lastModified: string | undefined;
    try {
      const res = await fetchWithRetry(SOURCE_URL, { method: "HEAD" }, 60_000);
      if (res.ok) lastModified = res.headers.get("last-modified") ?? undefined;
      else return { changed: true, reason: `HEAD returned HTTP ${res.status}` };
    } catch (error) {
      return { changed: true, reason: `HEAD failed (${(error as Error).message})` };
    }
    const base = lastModified ? { lastModified } : {};
    if (!prev) return { changed: true, ...base, reason: "no previous snapshot" };
    if (!lastModified) return { changed: true, reason: "no Last-Modified header" };
    if (prev.lastModified === lastModified) {
      return { changed: false, ...base, reason: `Last-Modified unchanged (${lastModified})` };
    }
    return {
      changed: true,
      ...base,
      reason: `Last-Modified changed (${prev.lastModified ?? "none"} → ${lastModified})`,
    };
  },

  async fetch(dir): Promise<RawSource> {
    const path = join(dir, "SDN_ENHANCED.XML");
    const fetchedAt = new Date().toISOString();
    const download = await downloadToFile(SOURCE_URL, path);
    return { path, fetchedAt, ...download };
  },

  parse(raw) {
    return parseOfacFile(raw.path);
  },

  fixture: fixtureVersions,
};
