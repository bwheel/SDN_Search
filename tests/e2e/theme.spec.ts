// The theme switch (PLAN.md §7.3, §10): three states, saved in localStorage,
// applied before first paint, kept across pages and reloads.

import { expect, type Page, test } from "@playwright/test";
import { BG, bodyBackground, THEME_KEY, themes } from "./helpers.ts";

const switchButton = (page: Page, name: "System" | "Light" | "Dark") =>
  page.getByRole("group", { name: "Color theme" }).getByRole("button", { name });

const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), THEME_KEY);

const label = (theme: "light" | "dark") => (theme === "dark" ? "Dark" : "Light");

test("defaults to the system theme", async ({ page }, info) => {
  await page.goto("./");
  expect(await bodyBackground(page)).toBe(BG[themes(info.project.name).system]);
  await expect(switchButton(page, "System")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  expect(await stored(page)).toBeNull();
});

test("a chosen theme applies at once and persists across reloads and pages", async ({
  page,
}, info) => {
  const { system, opposite } = themes(info.project.name);
  await page.goto("./");
  await switchButton(page, label(opposite)).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", opposite);
  expect(await bodyBackground(page)).toBe(BG[opposite]);
  await expect(switchButton(page, label(opposite))).toHaveAttribute("aria-pressed", "true");
  await expect(switchButton(page, "System")).toHaveAttribute("aria-pressed", "false");
  expect(await stored(page)).toBe(opposite);

  await page.reload();
  expect(await bodyBackground(page)).toBe(BG[opposite]);
  await expect(switchButton(page, label(opposite))).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL(/\/about\/$/);
  expect(await bodyBackground(page)).toBe(BG[opposite]);
  // The browser UI color follows the chosen theme too.
  for (const meta of await page.locator('meta[name="theme-color"]').all()) {
    await expect(meta).toHaveAttribute("content", opposite === "dark" ? "#14171b" : "#ffffff");
  }

  // Back to the system setting: the saved choice is removed.
  await switchButton(page, "System").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  expect(await bodyBackground(page)).toBe(BG[system]);
  expect(await stored(page)).toBeNull();
});

test("choosing the theme the system already uses still overrides it", async ({ page }, info) => {
  const { system } = themes(info.project.name);
  await page.goto("./");
  await switchButton(page, label(system)).click();
  expect(await stored(page)).toBe(system);
  await expect(page.locator("html")).toHaveAttribute("data-theme", system);
});

test("a saved theme is applied before the body exists (no flash)", async ({ page }, info) => {
  const { opposite } = themes(info.project.name);
  await page.addInitScript(
    ({ key, value }) => {
      localStorage.setItem(key, value);
      // Record data-theme when <body> is first parsed. Nothing can be painted
      // before that, so this is the theme of the first paint.
      const w = window as unknown as { themeAtBody?: string | null };
      const observer = new MutationObserver(() => {
        if (document.body) {
          w.themeAtBody = document.documentElement.getAttribute("data-theme");
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true, subtree: true });
    },
    { key: THEME_KEY, value: opposite },
  );
  await page.goto("help/");
  const themeAtBody = await page.evaluate(
    () => (window as unknown as { themeAtBody?: string | null }).themeAtBody,
  );
  expect(themeAtBody).toBe(opposite);
  expect(await bodyBackground(page)).toBe(BG[opposite]);
});

test("the switch works from the keyboard", async ({ page }) => {
  await page.goto("./");
  await switchButton(page, "Dark").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Shift+Tab");
  await expect(switchButton(page, "Light")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("a choice made in one tab reaches the other open tabs", async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto("./");
  await b.goto("about/");
  await switchButton(a, "Dark").click();
  await expect(b.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(switchButton(b, "Dark")).toHaveAttribute("aria-pressed", "true");
});

test("an invalid stored value falls back to the system theme", async ({ page }, info) => {
  await page.addInitScript((key) => localStorage.setItem(key, "purple"), THEME_KEY);
  await page.goto("./");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
  expect(await bodyBackground(page)).toBe(BG[themes(info.project.name).system]);
});
