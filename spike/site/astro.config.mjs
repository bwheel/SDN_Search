// @ts-check
// SPIKE: standalone Astro root used only to measure a ~20k-page build.
// Build with: node spike/build-pages.ts
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://bwheel.github.io",
  base: "/SDN_Search",
  trailingSlash: "always",
  publicDir: "./no-public",
  integrations: [sitemap()],
});
