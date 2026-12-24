// Every route in both themes: renders, has its meta tags, and passes axe.
// The project (playwright.config.ts) sets the system theme; each route is
// also checked with the opposite theme chosen in the theme switch, because
// a saved choice takes a different CSS path (data-theme on <html>).

import { expect, test } from "@playwright/test";
import { BG, bodyBackground, expectNoAxeViolations, ROUTES, THEME_KEY, themes } from "./helpers.ts";

for (const route of ROUTES) {
  test.describe(`${route.name} page`, () => {
    test("renders with one h1, landmarks and meta tags", async ({ page }) => {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(route.h1);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByRole("contentinfo")).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

      const head = page.locator("head");
      await expect(head.locator('meta[name="description"]')).toHaveAttribute("content", /.{40,}/);
      await expect(head.locator('meta[property="og:title"]')).toHaveAttribute("content", /.+/);
      await expect(head.locator('meta[property="og:image"]')).toHaveAttribute(
        "content",
        "https://bwheel.github.io/SDN_Search/og-image.png",
      );
      await expect(head.locator('meta[name="twitter:card"]')).toHaveAttribute(
        "content",
        "summary_large_image",
      );
      await expect(head.locator('link[rel="icon"]').first()).toHaveAttribute("href", /favicon/);
      if (route.noindex) {
        await expect(head.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
        await expect(head.locator('link[rel="canonical"]')).toHaveCount(0);
      } else {
        const canonical = `https://bwheel.github.io/SDN_Search/${route.path.replace("./", "")}`;
        await expect(head.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);
        await expect(head.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical);
        await expect(head.locator('meta[name="robots"]')).toHaveCount(0);
      }
    });

    test("has no axe violations in the system theme", async ({ page }, info) => {
      await page.goto(route.path);
      expect(await bodyBackground(page)).toBe(BG[themes(info.project.name).system]);
      await expectNoAxeViolations(page);
    });

    test("has no axe violations in the opposite theme, chosen in the switch", async ({
      page,
    }, info) => {
      const { opposite } = themes(info.project.name);
      await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
        key: THEME_KEY,
        value: opposite,
      });
      await page.goto(route.path);
      expect(await bodyBackground(page)).toBe(BG[opposite]);
      await expectNoAxeViolations(page);
    });
  });
}

test("the current page is marked in the main nav", async ({ page }) => {
  await page.goto("help/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "How to search" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await page.goto("data/ofac-sdn/");
  await expect(nav.getByRole("link", { name: "Data" })).toHaveAttribute("aria-current", "page");
});

test("the skip link is the first tab stop and moves focus to main", async ({ page }) => {
  await page.goto("about/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("the footer shows each dataset's data date and last check", async ({ page }) => {
  await page.goto("./");
  const footer = page.getByRole("contentinfo");
  await expect(footer).toContainText(
    /data as of [A-Z][a-z]+ \d{1,2}, \d{4}, last checked for updates [A-Z][a-z]+ \d{1,2}, \d{4}\./,
  );
  const times = footer.locator("time");
  await expect(times).toHaveCount(2);
  await expect(times.nth(0)).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
  await expect(times.nth(1)).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
});

test("the Data pages show when each list was last checked", async ({ page }) => {
  await page.goto("data/");
  await expect(page.getByRole("main")).toContainText(
    /Last checked for updates [A-Z][a-z]+ \d{1,2}, \d{4}/,
  );
  await page.goto("data/ofac-sdn/");
  await expect(page.locator("dt", { hasText: "Last checked" })).toBeVisible();
});

test("narrow screens do not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const route of ROUTES) {
    await page.goto(route.path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, route.name).toBeLessThanOrEqual(0);
  }
});

test("the no-JavaScript notice is hidden when JavaScript runs", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Search needs JavaScript")).toBeHidden();
});
