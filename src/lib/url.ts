// Links that respect the site's base path (/SDN_Search/ on GitHub Pages).

const BASE = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** A root-relative URL for a site path: url("data/") → "/SDN_Search/data/". */
export function url(path = ""): string {
  return BASE + path.replace(/^\//, "");
}

/** An absolute URL for a site path, for canonical and Open Graph tags. */
export function absoluteUrl(path: string, site: URL | undefined): string {
  if (!site) throw new Error("astro.config.mjs must set `site` for absolute URLs");
  return new URL(path.startsWith("/") ? path : url(path), site).href;
}

/** Whether a nav link points at the current page (or a page below it). */
export function isCurrent(href: string, pathname: string): boolean {
  const target = url(href);
  const here = pathname.endsWith("/") ? pathname : `${pathname}/`;
  return href === "" ? here === target : here.startsWith(target);
}
