import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

interface Route {
  path: string;
  name: string;
  h1: string;
  /** Kept out of search engines: robots noindex and no canonical URL. */
  noindex?: boolean;
}

/** Every route template the site has (PLAN.md §7.1), relative to the base URL. */
export const ROUTES: readonly Route[] = [
  { path: "./", name: "home", h1: "Super Sanctions Search" },
  { path: "about/", name: "about", h1: "About" },
  { path: "help/", name: "how to search", h1: "How to search" },
  { path: "privacy/", name: "privacy", h1: "Privacy" },
  { path: "data/", name: "data", h1: "Data & downloads" },
  { path: "data/ofac-sdn/", name: "dataset", h1: "OFAC Specially Designated Nationals (SDN) List" },
  { path: "entity/ofac-sdn/1001/", name: "entity", h1: "SAMPLE, Johnathan Quincy" },
  {
    path: "entity/ofac-sdn/1010/",
    name: "tombstone",
    h1: "FORMER EXAMPLE ENTERPRISES S.A.",
    noindex: true,
  },
  { path: "changes/", name: "changes", h1: "Recent changes" },
  { path: "changes/2026-12-04/", name: "change date", h1: "Changes on December 4, 2026" },
  { path: "no-such-page/", name: "404", h1: "Page not found", noindex: true },
];

export const THEME_KEY = "sss-theme";

export type Theme = "light" | "dark";

/** Background of <body> in each theme (--color-bg in tokens.css). */
export const BG = { light: "rgb(255, 255, 255)", dark: "rgb(20, 23, 27)" } as const;

/** The project's system theme (playwright.config.ts) and its opposite. */
export function themes(projectName: string): { system: Theme; opposite: Theme } {
  const system: Theme = projectName === "dark" ? "dark" : "light";
  return { system, opposite: system === "dark" ? "light" : "dark" };
}

export async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
  }));
  expect(summary).toEqual([]);
  return results;
}

export const bodyBackground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
