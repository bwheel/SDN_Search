# Plan: turn on GoatCounter page-view counting

Status: **deferred until the site has its new URL**, then needs the account · Written 2026-12-22

## Goal

Count page views by path, with no cookies and no searches recorded, as the Privacy page already describes.

## What already exists

The code shipped at launch and is off:

- `src/lib/analytics.ts`: an inline beacon, not GoatCounter's `count.js`. After load it sends one `POST https://<code>.goatcounter.com/count?p=<location.pathname>` with no referrer and no credentials. It does nothing on `localhost`, in frames, in automated browsers or before a prerendered page is shown.
- `src/layouts/BaseLayout.astro` adds it when `site.goatcounter` is set.
- `src/pages/privacy.astro` switches to the analytics wording when it is set.
- Unit tests in `tests/unit/analytics.test.ts`.

So turning it on is one line plus checks.

## Needs from the owner

1. Create an account at goatcounter.com (free for non-commercial use).
2. Pick the site code, the `<code>` in `<code>.goatcounter.com`: lowercase letters, digits and hyphens.
3. In the site's settings:
   - Keep **collect individual pageviews** off (the default).
   - Switch off the collection of anything the beacon never sends anyway (referrer, screen size), so the dashboard does not suggest otherwise.
   - Optional: make the dashboard public. That would suit a privacy-first site; the Privacy page could link to it.
4. Tell Claude the code.

## Steps (Claude, on a branch, PR into `rewrite`)

1. Set `goatcounter: "<code>"` in `src/site.config.ts`.
2. Re-read GoatCounter's privacy policy. If it changed since 8 June 2025, update the wording in `src/pages/privacy.astro` and the comment in `src/lib/analytics.ts`.
3. Run unit tests, the fixture E2E + axe suite and the smoke test. The beacon must not fire in tests (`navigator.webdriver`).
4. Build and check the output: the inline script is on every page with the right code; the Privacy page shows the analytics paragraphs.
5. PR into `rewrite`, then `rewrite` → `master` (ask before each merge).

## Check on the live site

- Load a few pages, including a search (`/#q=…`) and an entity page. In DevTools, each page sends exactly one request to `<code>.goatcounter.com/count` with only `p=/SDN_Search/…`, no fragment, no `Referer` header, no cookies.
- The GoatCounter dashboard shows those paths within a minute or so.
- Lighthouse still scores 100 on best practices for home.

## Done when

- The site code is on `master` and hits show up in the dashboard.
- This plan is deleted, with its mention in `docs/design.md`.
