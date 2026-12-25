// RSS items for the change logs: one item per update
// date, titled with the counts per list, holding the names added, removed and
// changed as links. Long lists are cut, with a link to the date's page.

import { changeCounts, countsText, fieldList } from "./entity-view.ts";
import { formatCount, formatDate } from "./format.ts";
import type { ChangeLog } from "./schema.ts";

/**
 * At most this many names per list and kind of change in one item. They stay in
 * id order: sorted by name, every cut list would start with "A" and digits.
 */
export const FEED_NAMES_PER_GROUP = 50;

export interface FeedContext {
  /** Absolute URL of the site root, ending in "/". */
  siteUrl: string;
  /** Short name of a list: "OFAC SDN". */
  listName: (dataset: string) => string;
  /** Site path of an entry's page (live or tombstone), or null if it has none. */
  pagePath: (id: string) => string | null;
}

export interface FeedItem {
  title: string;
  link: string;
  pubDate: Date;
  description: string;
  content: string;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function feedItem(log: ChangeLog, ctx: FeedContext): FeedItem {
  const link = `${ctx.siteUrl}changes/${log.date}/`;
  const sets = Object.entries(log.datasets);
  const heads = sets.map(([id, set]) => `${ctx.listName(id)} ${countsText(changeCounts(set))}`);
  let html = "";
  for (const [id, set] of sets) {
    if (sets.length > 1) html += `<h2>${escapeHtml(ctx.listName(id))}</h2>`;
    const group = (label: string, refs: { id: string; name: string; fields?: string[] }[]) => {
      if (refs.length === 0) return;
      html += `<p><strong>${label} (${formatCount(refs.length)})</strong></p><ul>`;
      for (const r of refs.slice(0, FEED_NAMES_PER_GROUP)) {
        const path = ctx.pagePath(r.id);
        const name = escapeHtml(r.name);
        html += `<li>${path ? `<a href="${escapeHtml(ctx.siteUrl + path)}">${name}</a>` : name}`;
        if (r.fields) html += `: ${escapeHtml(fieldList(r.fields))}`;
        html += "</li>";
      }
      const more = refs.length - FEED_NAMES_PER_GROUP;
      if (more > 0)
        html += `<li><a href="${escapeHtml(link)}">and ${formatCount(more)} more</a></li>`;
      html += "</ul>";
    };
    group("Added", set.added);
    group("Removed", set.removed);
    group("Changed", set.modified);
  }
  return {
    title: `${heads.join("; ")} (${formatDate(log.date)})`,
    link,
    pubDate: new Date(`${log.date}T00:00:00Z`),
    description: `Changes on ${formatDate(log.date)}: ${heads.join("; ")}.`,
    content: html,
  };
}
