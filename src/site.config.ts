// Site-wide settings: name, descriptions, navigation and links. Pages and
// components read these instead of repeating them.

export const site = {
  name: "Sanctions Search",
  shortName: "Sanctions Search",
  description:
    "Free, private search of the OFAC SDN sanctions list. Fuzzy name matching, ID numbers and addresses, updated daily. Searches never leave your device.",
  repoUrl: "https://github.com/bwheel/SDN_Search",
  /**
   * How often the refresh job checks for new data (PLAN.md §9): the cron in
   * .github/workflows/refresh.yml (tests/unit/toolchain.test.ts keeps them in step).
   * No time of day: GitHub often starts scheduled runs hours late.
   */
  refreshSchedule: "every day",
  /**
   * GoatCounter site code, e.g. "sss" for sss.goatcounter.com (PLAN.md §7.4).
   * Unset: no analytics at all. Set: every page counts its path once loaded
   * (src/lib/analytics.ts), and the Privacy page describes it.
   */
  goatcounter: undefined as string | undefined,
  /** Browser UI colors (meta theme-color), matching --color-bg in tokens.css. */
  themeColor: { light: "#ffffff", dark: "#14171b" },
} as const;

/** Header navigation (PLAN.md §7.3). */
export const nav = [
  { href: "", label: "Search" },
  { href: "changes/", label: "Changes" },
  { href: "data/", label: "Data" },
  { href: "help/", label: "How to search" },
  { href: "about/", label: "About" },
] as const;

/** localStorage key for the theme choice ("light" | "dark"; absent = system). */
export const THEME_STORAGE_KEY = "sss-theme";
