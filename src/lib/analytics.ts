// GoatCounter page-view counting (PLAN.md §7.4), as a small inline script
// instead of GoatCounter's count.js, so no third-party script is loaded
// (§2: no third-party CDNs) and exactly one thing is sent: the page path.
//
// What the request carries, by design:
// - `p` = location.pathname. Never the query string, never the fragment
//   (where searches live, §7.1), never the title or screen size.
// - No Referer header (referrerPolicy "no-referrer") and no cookies
//   (credentials "omit"), so not even this site's own address goes along.
// GoatCounter itself still sees the request's IP address and User-Agent; its
// privacy policy says it keeps only derived totals (browser, system,
// location, language) and holds IP + User-Agent in memory for up to 8 hours
// to recognise a returning visit. The Privacy page says this in words.
//
// It runs after the page has loaded, only on the production host (never on
// localhost, `astro preview` or in tests), never in a frame or for automated
// browsers, and waits until a prerendered page is actually shown.

/** A GoatCounter site code: the `code` in code.goatcounter.com. */
const CODE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The /count endpoint for a site code. */
export function goatcounterEndpoint(code: string): string {
  if (!CODE.test(code)) throw new Error(`Invalid GoatCounter site code: ${JSON.stringify(code)}`);
  return `https://${code}.goatcounter.com/count`;
}

/**
 * The inline script that counts one page view, for a <script is:inline>.
 * `host` is the production hostname (from Astro's `site`); elsewhere it does nothing.
 */
export function goatcounterScript(code: string, host: string): string {
  const endpoint = JSON.stringify(goatcounterEndpoint(code));
  return `(function () {
  var endpoint = ${endpoint}, host = ${JSON.stringify(host)};
  function count() {
    if (location.hostname !== host || navigator.webdriver || window.top !== window) return;
    var url = endpoint + "?p=" + encodeURIComponent(location.pathname);
    try {
      fetch(url, { method: "POST", mode: "no-cors", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer" }).catch(function () {});
    } catch (e) {}
  }
  function start() {
    if (document.prerendering) document.addEventListener("prerenderingchange", count, { once: true });
    else count();
  }
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
})();`;
}
