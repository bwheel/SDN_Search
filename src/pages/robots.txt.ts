// robots.txt. Crawlers only read it at the domain root, so on GitHub Pages
// under /SDN_Search/ it takes effect only once the site has its own domain
// (PLAN.md §12). The sitemap is also linked from every page's <head>.
import type { APIRoute } from "astro";
import { absoluteUrl } from "../lib/url.ts";

export const GET: APIRoute = ({ site }) =>
  new Response(
    [
      "User-agent: *",
      "Allow: /",
      "",
      `Sitemap: ${absoluteUrl("sitemap-index.xml", site)}`,
      "",
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
