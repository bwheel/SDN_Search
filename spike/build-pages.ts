// SPIKE: times `astro build` of spike/site (~20k entity pages) and reports
// wall time, peak RSS, page count and output size.
//
// Usage: node spike/build-pages.ts [--cores 0-3] [--entities path.ndjson]

import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    cores: { type: "string" },
    entities: { type: "string", default: "data/spike/entities.ndjson" },
  },
});

const astro = ["node_modules/astro/bin/astro.mjs", "build", "--root", "spike/site"];
const cmd = values.cores
  ? ["/usr/bin/time", "-v", "taskset", "-c", values.cores, process.execPath, ...astro]
  : ["/usr/bin/time", "-v", process.execPath, ...astro];

const res = spawnSync(cmd[0] as string, cmd.slice(1), {
  env: { ...process.env, SPIKE_ENTITIES: values.entities, ASTRO_TELEMETRY_DISABLED: "1" },
  encoding: "utf8",
  maxBuffer: 1024 ** 3,
});
if (res.status !== 0) {
  console.error(res.stdout.slice(-4000), res.stderr.slice(-4000));
  process.exit(1);
}

const grab = (re: RegExp) => res.stderr.match(re)?.[1] ?? "?";
let files = 0;
let bytes = 0;
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else {
      files++;
      bytes += s.size;
    }
  }
};
walk("spike/site/dist");

console.log(
  res.stdout
    .split("\n")
    .filter((l) => /built in|Complete|sitemap/i.test(l))
    .join("\n"),
);
console.log(
  JSON.stringify(
    {
      cores: values.cores ?? "all",
      wallClock: grab(/Elapsed \(wall clock\) time.*?: (\S+)/),
      userSeconds: grab(/User time \(seconds\): (\S+)/),
      cpuPercent: grab(/Percent of CPU this job got: (\S+)/),
      peakRssMB: Math.round(Number(grab(/Maximum resident set size \(kbytes\): (\d+)/)) / 1024),
      outputFiles: files,
      outputMB: Math.round(bytes / 2 ** 20),
    },
    null,
    1,
  ),
);
