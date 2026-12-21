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
