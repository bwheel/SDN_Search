// WCAG 2.2 AA contrast of the design tokens (src/styles/tokens.css) in both
// themes. axe checks what a page renders; this also covers states it may not
// see (hover colors, focus rings, notices) and fails fast on a token edit.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("../../src/styles/tokens.css", import.meta.url), "utf8");

const tokens = new Map<string, { light: string; dark: string }>();
for (const m of css.matchAll(/--([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)) {
  tokens.set(m[1] as string, { light: m[2] as string, dark: m[3] as string });
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5; // 1.4.3 normal text
const UI = 3; // 1.4.11 non-text contrast (control borders, focus indicators)

// [foreground, background, minimum]
const pairs: [string, string, number][] = [
  ...["bg", "surface", "surface-raised", "accent-subtle", "notice-bg", "mark"].map(
    (bg): [string, string, number] => ["text", bg, TEXT],
  ),
  ["text-muted", "bg", TEXT],
  ["text-muted", "surface", TEXT],
  ["text-muted", "surface-raised", TEXT],
  ...["bg", "surface", "accent-subtle", "notice-bg"].map((bg): [string, string, number] => [
    "accent",
    bg,
    TEXT,
  ]),
  ["accent-hover", "bg", TEXT],
  ["accent-hover", "surface", TEXT],
  ["on-accent", "accent", TEXT],
  ["on-accent", "accent-hover", TEXT],
  ["border-strong", "bg", UI],
  ["border-strong", "surface", UI],
  ["focus", "bg", UI],
  ["focus", "surface", UI],
  ["focus", "accent-subtle", UI],
  ["notice-border", "notice-bg", UI],
  // Search results: the score stripe on each result's left edge.
  ["accent", "bg", UI],
  ["notice-border", "bg", UI],
];

describe("design token contrast", () => {
  test("tokens.css defines every color with light-dark()", () => {
    for (const [fg, bg] of pairs) {
      expect(tokens.has(`color-${fg}`), `--color-${fg}`).toBe(true);
      expect(tokens.has(`color-${bg}`), `--color-${bg}`).toBe(true);
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test.each(pairs)(`${theme}: %s on %s ≥ %d:1`, (fg, bg, min) => {
      const a = tokens.get(`color-${fg}`)?.[theme] ?? "";
      const b = tokens.get(`color-${bg}`)?.[theme] ?? "";
      expect(contrast(a, b)).toBeGreaterThanOrEqual(min);
    });
  }

  test("contrast() matches known values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});
