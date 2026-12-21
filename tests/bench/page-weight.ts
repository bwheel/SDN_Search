// Page weight per built page: HTML, CSS and JS, raw and gzipped (level 6,
// close to what GitHub Pages serves). CSS and JS count both external files
// the page links and inline <style>/<script> blocks. Images, icons and the
// search index are not counted.
//
// Entity pages (one per entry, ~20k with live data) are summarized: count,
// median, 95th percentile and largest by gzipped total, plus the total bytes.
//
// Run after `pnpm build`: pnpm bench:pages [--dist dist] [--json]

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

const { values } = parseArgs({
  options: { dist: { type: "string", default: "dist" }, json: { type: "boolean" } },
});
const dist = values.dist as string;
const BASE = "/SDN_Search/";

interface Size {
  raw: number;
  gzip: number;
}
const size = (text: string): Size => ({
  raw: Buffer.byteLength(text),
  gzip: gzipSync(text, { level: 6 }).length,
});
const add = (a: Size, b: Size): Size => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip });
const ZERO: Size = { raw: 0, gzip: 0 };

async function htmlFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await htmlFiles(path)));
    else if (entry.name.endsWith(".html")) out.push(path);
  }
  return out.sort();
}

const asset = (href: string) => readFile(join(dist, href.replace(BASE, "")), "utf8");

interface Row {
  page: string;
  html: Size;
  css: Size;
  js: Size;
  total: Size;
}

const rows: Row[] = [];
for (const file of await htmlFiles(dist)) {
  const html = await readFile(file, "utf8");
  let css = ZERO;
  let js = ZERO;
  // Bytes in separate files, fetched on top of the HTML.
  let external = ZERO;
  for (const m of html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)) {
    const s = size(await asset(m[1] as string));
    css = add(css, s);
    external = add(external, s);
  }
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    css = add(css, size(m[1] ?? ""));
  }
  for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = /src="([^"]+)"/.exec(m[1] ?? "")?.[1];
    const s = size(src ? await asset(src) : (m[2] ?? ""));
    js = add(js, s);
    if (src) external = add(external, s);
  }
  const page = size(html);
  rows.push({
    page: `/${relative(dist, file).replace(/index\.html$/, "")}`,
    html: page,
    css,
    js,
    total: add(page, external),
  });
}

const isEntity = (page: string) => page.startsWith("/entity/");
const sitePages = rows.filter((r) => !isEntity(r.page));
const entityPages = rows
  .filter((r) => isEntity(r.page))
  .sort((a, b) => a.total.gzip - b.total.gzip);
const at = (q: number) =>
  entityPages[Math.min(entityPages.length - 1, Math.floor(q * entityPages.length))];
const entitySummary =
  entityPages.length === 0
    ? []
    : [
        { label: "entity median", row: at(0.5) },
        { label: "entity p95", row: at(0.95) },
        { label: "entity largest", row: entityPages[entityPages.length - 1] },
      ];
const entityTotal = entityPages.reduce((sum, r) => add(sum, r.html), ZERO);

if (values.json) {
  console.log(
    JSON.stringify(
      {
        pages: sitePages,
        entities: { count: entityPages.length, html: entityTotal, summary: entitySummary },
      },
      null,
      2,
    ),
  );
} else {
  const kb = (n: number) => (n / 1024).toFixed(1).padStart(6);
  const cell = (s: Size) => `${kb(s.raw)} / ${kb(s.gzip)}`;
  console.log(
    "KiB, raw / gzip. HTML includes inline <style>/<script>; CSS and JS count inline and linked code; total = HTML + linked files.",
  );
  const line = (label: string, r: Row) =>
    console.log(
      `${label.padEnd(24)} ${cell(r.html)} ${cell(r.css)} ${cell(r.js)} ${cell(r.total)}`,
    );
  console.log(
    `${"page".padEnd(24)} ${"HTML".padStart(15)} ${"CSS".padStart(15)} ${"JS".padStart(15)} ${"total".padStart(15)}`,
  );
  for (const r of sitePages) line(r.page, r);
  for (const { label, row } of entitySummary)
    if (row) line(`${label} (${row.page.split("/").slice(-2, -1)})`, row);
  if (entityPages.length > 0) {
    console.log(
      `${entityPages.length} entity pages, HTML ${(entityTotal.raw / 2 ** 20).toFixed(1)} MiB raw / ${(entityTotal.gzip / 2 ** 20).toFixed(1)} MiB gzip in all`,
    );
  }
}
