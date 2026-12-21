// A basic web app manifest: name, icons and colors for "add to home screen"
// and browser UI. Not a PWA: there is no service worker (PLAN.md §7.1).
import type { APIRoute } from "astro";
import { url } from "../lib/url.ts";
import { site } from "../site.config.ts";

export const GET: APIRoute = () =>
  new Response(
    `${JSON.stringify(
      {
        name: site.name,
        short_name: site.shortName,
        description: site.description,
        start_url: url(),
        scope: url(),
        display: "browser",
        background_color: site.themeColor.light,
        theme_color: site.themeColor.light,
        icons: [
          { src: url("icon-192.png"), sizes: "192x192", type: "image/png" },
          { src: url("icon-512.png"), sizes: "512x512", type: "image/png" },
          { src: url("favicon.svg"), sizes: "any", type: "image/svg+xml" },
        ],
      },
      null,
      2,
    )}\n`,
    { headers: { "Content-Type": "application/manifest+json" } },
  );
