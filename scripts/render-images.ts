// Renders the site's PNG images from their sources with headless Chromium:
//   site-public/favicon.svg     → favicon-32.png, apple-touch-icon.png,
//                                 icon-192.png, icon-512.png
//   scripts/images/og.html      → og-image.png (1200×630, Open Graph)
//
// Run after changing the logo or the OG card: node scripts/render-images.ts
// The PNGs are committed (they are small and change rarely).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const root = new URL("../", import.meta.url).pathname;
const out = (file: string) => join(root, "site-public", file);

const browser = await chromium.launch();
try {
  const svg = await readFile(out("favicon.svg"), "utf8");
  // size: canvas; pad: transparent (false) or white padded (true, for iOS)
  const icons = [
    { file: "favicon-32.png", size: 32, pad: false },
    { file: "icon-192.png", size: 192, pad: false },
    { file: "icon-512.png", size: 512, pad: false },
    { file: "apple-touch-icon.png", size: 180, pad: true },
  ];
  for (const icon of icons) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    const inner = icon.pad ? Math.round(icon.size * 0.8) : icon.size;
    const bg = icon.pad ? "#ffffff" : "transparent";
    await page.setContent(
      `<body style="margin:0;display:grid;place-items:center;width:${icon.size}px;height:${icon.size}px;background:${bg}">` +
        `<img style="width:${inner}px;height:${inner}px" src="data:image/svg+xml,${encodeURIComponent(svg)}"></body>`,
    );
    await page.screenshot({ path: out(icon.file), omitBackground: !icon.pad });
    await page.close();
    console.log(`site-public/${icon.file}`);
  }

  const og = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await og.goto(pathToFileURL(join(root, "scripts/images/og.html")).href);
  await og.screenshot({ path: out("og-image.png") });
  console.log("site-public/og-image.png");
} finally {
  await browser.close();
}
