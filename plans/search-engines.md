# Plan: submit the site to search engines

Status: **deferred until the site has its new URL** (PLAN.md §22); replace the addresses below with the new one · From PLAN.md §20.4, open item 3 (§16.5.2, §18.5.4) · Written 2026-12-22

## Goal

Google and Bing know about `https://bwheel.github.io/SDN_Search/sitemap-index.xml`, so the 19,635 entity pages, the change pages and the site pages get indexed, and pages for delisted entries drop out.

## Why it has to be done by hand

Crawlers read `robots.txt` only at the domain root (`https://bwheel.github.io/robots.txt`), not at `/SDN_Search/robots.txt`. The site's `Sitemap:` line there is never seen, so the sitemap must be submitted in each search engine's console. It is a one-time step: the sitemap is rebuilt on every deploy and the engines re-fetch it themselves.

## Needs from the owner

- A Google account for Search Console and a Microsoft account for Bing Webmaster Tools.
- The verification codes those consoles give you.

## Steps

1. **Google Search Console** (owner)
   - Add property → **URL prefix** → `https://bwheel.github.io/SDN_Search/`. A Domain property is not possible: `github.io` is not yours.
   - Choose the **HTML tag** method and copy the `content` value of `<meta name="google-site-verification" content="…">`. Do not press Verify yet.
2. **Add the verification tag** (Claude, on a branch, PR into `rewrite`)
   - Add `verification: { google?: string; bing?: string }` to `src/site.config.ts`.
   - In `src/layouts/BaseLayout.astro`, emit `<meta name="google-site-verification">` and `<meta name="msvalidate.01">` when set. Home page only is enough; every page is simpler and harmless.
   - Unit test: the tags appear only when the codes are set.
   - Merge to `master` and let the deploy finish.
3. **Verify and submit** (owner)
   - Search Console: press Verify. Then **Sitemaps** → enter `sitemap-index.xml` → Submit.
   - Optional: **URL Inspection** on the home page → Request indexing.
4. **Bing Webmaster Tools** (owner)
   - Easiest: **Import from Google Search Console**. It verifies the site and imports the sitemap.
   - Otherwise: add `https://bwheel.github.io/SDN_Search/`, verify with the `msvalidate.01` tag (step 2), then **Sitemaps** → submit the full sitemap URL.
5. **Check after a week or two** (owner, Claude can help read it)
   - Search Console → Sitemaps: both chunks read "Success" with about 19,600 + 20 discovered URLs.
   - Pages report: tombstones show as "Excluded by 'noindex' tag", which is intended.

## Optional follow-up: `<lastmod>`

The sitemap has no `<lastmod>` dates, so engines see added and removed URLs but not which entity pages changed. The pipeline already knows each entity's last change date (the history on entity pages, §18). Adding it through `@astrojs/sitemap`'s `serialize` option would help recrawls. Small change; decide after the sitemap is accepted.

## Done when

- Both engines show the sitemap as read successfully.
- Verification codes are in `src/site.config.ts` on `master`.
- PLAN.md §20.4 item 3 is marked done.
