// /changes/feed.xml: RSS 2.0, one item per update (src/lib/feed.ts), newest
// first. With no change logs yet it is a valid feed with no items.

import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getEntityData, pageRef } from "../../lib/entity-data.ts";
import { feedItem } from "../../lib/feed.ts";
import { absoluteUrl } from "../../lib/url.ts";
import { site } from "../../site.config.ts";

/** The newest updates the feed carries; older ones stay on /changes/. */
const MAX_ITEMS = 100;

export async function GET(context: APIContext) {
  const data = await getEntityData();
  const siteUrl = absoluteUrl("", context.site);
  const ctx = {
    siteUrl,
    listName: (id: string) => data.datasets.get(id)?.shortTitle ?? id,
    pagePath: (id: string) => pageRef(data, id)?.path ?? null,
  };
  return rss({
    title: `${site.name}: changes`,
    description:
      "Entries added to, removed from and changed on the sanctions lists this site carries, by update.",
    site: siteUrl,
    items: data.changeLogs.slice(0, MAX_ITEMS).map((log) => feedItem(log, ctx)),
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
    customData: `<language>en-us</language><atom:link href="${siteUrl}changes/feed.xml" rel="self" type="application/rss+xml"/>`,
    trailingSlash: true,
  });
}
