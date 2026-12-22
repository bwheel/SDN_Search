// GoatCounter counting (PLAN.md §7.4): the inline script sends the page path
// and nothing else, only on the production host, after load.

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { goatcounterEndpoint, goatcounterScript } from "../../src/lib/analytics.ts";

interface Sent {
  url: string;
  init: Record<string, unknown>;
}

/** Runs the script in a fake page and returns what it fetched. */
function run(opts: {
  hostname?: string;
  pathname?: string;
  readyState?: string;
  webdriver?: boolean;
  framed?: boolean;
  prerendering?: boolean;
  fireLoad?: boolean;
  fireShow?: boolean;
}): Sent[] {
  const sent: Sent[] = [];
  const listeners = new Map<string, () => void>();
  const docListeners = new Map<string, () => void>();
  const window: Record<string, unknown> = {};
  window.top = opts.framed ? {} : window;
  const context = {
    window,
    location: {
      hostname: opts.hostname ?? "bwheel.github.io",
      pathname: opts.pathname ?? "/SDN_Search/",
      search: "?q=secret",
      hash: "#q=putin",
      href: "https://bwheel.github.io/SDN_Search/?q=secret#q=putin",
    },
    navigator: { webdriver: opts.webdriver ?? false },
    document: {
      readyState: opts.readyState ?? "complete",
      title: "A title",
      referrer: "https://example.test/from",
      prerendering: opts.prerendering ?? false,
      addEventListener: (type: string, fn: () => void) => docListeners.set(type, fn),
    },
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    fetch: (url: string, init: Record<string, unknown>) => {
      sent.push({ url, init });
      return Promise.resolve();
    },
  };
  runInNewContext(goatcounterScript("sss", "bwheel.github.io"), context);
  if (opts.fireLoad) listeners.get("load")?.();
  if (opts.fireShow) docListeners.get("prerenderingchange")?.();
  return sent;
}

describe("GoatCounter", () => {
  it("builds the endpoint from a valid site code only", () => {
    expect(goatcounterEndpoint("sss")).toBe("https://sss.goatcounter.com/count");
    expect(() => goatcounterEndpoint("evil.example/x")).toThrow();
    expect(() => goatcounterEndpoint("")).toThrow();
  });

  it("sends the path only: no query, fragment, title, referrer, screen or cookies", () => {
    const [sent, ...rest] = run({ pathname: "/SDN_Search/entity/ofac-sdn/7157/" });
    expect(sent).toBeDefined();
    expect(rest).toHaveLength(0);
    if (!sent) return;
    const url = new URL(sent.url);
    expect(url.origin + url.pathname).toBe("https://sss.goatcounter.com/count");
    expect([...url.searchParams.keys()]).toEqual(["p"]);
    expect(url.searchParams.get("p")).toBe("/SDN_Search/entity/ofac-sdn/7157/");
    expect(sent.url).not.toMatch(/secret|putin|title|example/i);
    expect(sent.init).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    });
  });

  it("waits for the load event", () => {
    expect(run({ readyState: "interactive" })).toHaveLength(0);
    expect(run({ readyState: "interactive", fireLoad: true })).toHaveLength(1);
  });

  it("waits until a prerendered page is shown", () => {
    expect(run({ prerendering: true })).toHaveLength(0);
    expect(run({ prerendering: true, fireShow: true })).toHaveLength(1);
  });

  it("does nothing off the production host, in a frame or in an automated browser", () => {
    expect(run({ hostname: "localhost" })).toHaveLength(0);
    expect(run({ hostname: "127.0.0.1" })).toHaveLength(0);
    expect(run({ framed: true })).toHaveLength(0);
    expect(run({ webdriver: true })).toHaveLength(0);
  });
});
