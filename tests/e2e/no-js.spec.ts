// Content pages work without JavaScript (PLAN.md §7.3, §10).

import { expect, test } from "@playwright/test";
import { BG, bodyBackground, ROUTES, themes } from "./helpers.ts";

test.use({ javaScriptEnabled: false });

for (const route of ROUTES) {
  test(`${route.name} page works without JavaScript`, async ({ page }, info) => {
    await page.goto(route.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(route.h1);
    // The system theme still applies; the switch, which needs JS, is hidden.
    expect(await bodyBackground(page)).toBe(BG[themes(info.project.name).system]);
    await expect(page.getByRole("group", { name: "Color theme" })).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });
}

test("the home page points to the downloads when search cannot run", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Search needs JavaScript")).toBeVisible();
  // The search box, which cannot work, is not shown; the introduction is.
  await expect(page.getByRole("search")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Lists included" })).toBeVisible();
  await page.getByRole("link", { name: "download the full lists" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Data & downloads");
});

test("nav links work without JavaScript", async ({ page }) => {
  await page.goto("./");
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const [link, h1] of [
    ["Changes", "Recent changes"],
    ["Data", "Data & downloads"],
    ["How to search", "How to search"],
    ["About", "About"],
    ["Search", "Super Sanctions Search"],
  ] as const) {
    await nav.getByRole("link", { name: link, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
  }
});
