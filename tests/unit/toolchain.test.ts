import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

describe("toolchain pins", () => {
  it(".nvmrc and package.json engines name the same Node major", () => {
    const nvmrcMajor = read(".nvmrc").trim().split(".")[0];
    const engines: string = JSON.parse(read("package.json")).engines.node;
    expect(engines).toContain(`>=${nvmrcMajor}.`);
    expect(engines).toContain(`<${Number(nvmrcMajor) + 1}`);
  });
});

describe("workflows", () => {
  it("refresh.yml runs at the time the site states (site.refreshSchedule)", async () => {
    const { site } = await import("../../src/site.config.ts");
    const cron = /cron: "(\d+) (\d+) \* \* \*"/.exec(read(".github/workflows/refresh.yml"));
    expect(cron, "a daily cron").not.toBeNull();
    const [minute, hour] = [Number(cron?.[1]), Number(cron?.[2])];
    expect(site.refreshSchedule).toBe("every day at about 23:00 UTC");
    expect(hour).toBe(23);
    expect(minute).toBeLessThan(30);
  });

  it("every Pages deploy shares the `pages` concurrency group and is never cancelled", () => {
    const deploy = read(".github/workflows/deploy.yml");
    expect(deploy).toContain("uses: actions/deploy-pages@");
    expect(deploy).toMatch(/concurrency:\n {2}group: pages\n {2}cancel-in-progress: false/);
    expect(read(".github/workflows/refresh.yml")).toContain("uses: ./.github/workflows/deploy.yml");
    for (const name of ["ci.yml", "refresh.yml"]) {
      expect(read(`.github/workflows/${name}`)).not.toContain("actions/deploy-pages@");
    }
  });
});
