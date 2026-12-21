// SPIKE: browser-side benchmark core. Runs in a Web Worker (worker.js) or on
// the main thread (index.html?mode=main). Plain JS so the browser can load it
// without a build step.
import MiniSearch from "/minisearch.js";

// Must match spike/build-index.ts.
const msOptions = {
  fields: ["n"],
  idField: "id",
  tokenize: (s) => s.split(" "),
  processTerm: (t) => t || null,
};

// Same as spike/normalize.ts.
function normalize(input) {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function jaroWinkler(a, b) {
  if (a === b) return 1;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false);
  const bm = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (!bm[j] && a[i] === b[j]) {
        am[i] = bm[j] = true;
        m++;
        break;
      }
    }
  }
  if (m === 0) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const j = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let p = 0;
  while (p < 4 && a[p] === b[p]) p++;
  return j + p * 0.1 * (1 - j);
}

const tokenSort = (s) => s.split(" ").sort().join(" ");

export const QUERIES = [
  "putin",
  "vladimir putin",
  "putin vladimir",
  "vladmir puttin",
  "lukashenko",
  "lukashenka alyaksandr",
  "лукашенко",
  "Путин",
  "hizballah",
  "al-qaida",
  "o'brien",
  "banco nacional de cuba",
  "aerocaribbean",
  "kim jong un",
  "rosneft",
  "mohammed",
  "mohamad ali",
  "islamic revolutionary guard corps",
  "a",
  "al",
  "co ltd",
  "shipping",
];

const searchOptions = {
  prefix: true,
  fuzzy: (term) => (term.length > 3 ? 0.2 : false),
  maxFuzzy: 2,
  combineWith: "OR",
};

function runQuery(ms, summary, raw) {
  const q = normalize(raw);
  if (!q) return { candidates: 0, entities: 0 };
  const hits = ms.search(q, searchOptions);
  // Rescore the top 300 candidates (string similarity on the full name),
  // then keep the best per entity, as Phase 2's scorer will.
  const qs = tokenSort(q);
  const best = new Map();
  for (const hit of hits.slice(0, 300)) {
    const [ei, , weak, display] = summary.names[hit.id];
    const n = normalize(display);
    let s = Math.max(jaroWinkler(q, n), jaroWinkler(qs, tokenSort(n))) * 100;
    if (weak) s -= 5;
    if (!best.has(ei) || best.get(ei) < s) best.set(ei, s);
  }
  const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50);
  return {
    candidates: hits.length,
    entities: best.size,
    top: ranked.slice(0, 3).map(([ei, s]) => `${summary.entities[ei][1]} (${Math.round(s)})`),
  };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))];
};

export async function run({ repeats = 15 } = {}) {
  const t0 = performance.now();
  const [idxRes, sumRes] = await Promise.all([
    fetch("/index/names-index.json"),
    fetch("/index/summary.json"),
  ]);
  const [idxText, sumText] = await Promise.all([idxRes.text(), sumRes.text()]);
  const t1 = performance.now();
  const summary = JSON.parse(sumText);
  const t2 = performance.now();
  const ms = MiniSearch.loadJSON(idxText, msOptions);
  const t3 = performance.now();

  // First query after load (cold JIT) is what a user feels first.
  const firstQuery = (() => {
    const s = performance.now();
    runQuery(ms, summary, "vladimir putin");
    return performance.now() - s;
  })();

  const all = [];
  const perQuery = {};
  for (const q of QUERIES) {
    runQuery(ms, summary, q); // warm-up
    const times = [];
    let info;
    for (let i = 0; i < repeats; i++) {
      const s = performance.now();
      info = runQuery(ms, summary, q);
      times.push(performance.now() - s);
    }
    all.push(...times);
    perQuery[q] = { medianMs: +median(times).toFixed(2), ...info };
  }

  // Tier 2 in the background: measure separately.
  const t4 = performance.now();
  const [idsRes, plRes] = await Promise.all([
    fetch("/index/ids.json"),
    fetch("/index/places-index.json"),
  ]);
  const [idsText, plText] = await Promise.all([idsRes.text(), plRes.text()]);
  const t5 = performance.now();
  JSON.parse(idsText);
  const places = JSON.parse(plText);
  MiniSearch.loadJS(places.index, msOptions);
  const t6 = performance.now();

  return {
    tier1: {
      downloadMs: +(t1 - t0).toFixed(0),
      parseSummaryMs: +(t2 - t1).toFixed(0),
      loadIndexMs: +(t3 - t2).toFixed(0),
      readyMs: +(t3 - t0).toFixed(0),
    },
    firstQueryMs: +firstQuery.toFixed(1),
    queries: {
      medianMs: +median(all).toFixed(2),
      p95Ms: +pct(all, 95).toFixed(2),
      maxMs: +Math.max(...all).toFixed(2),
    },
    tier2: { downloadMs: +(t5 - t4).toFixed(0), loadMs: +(t6 - t5).toFixed(0) },
    perQuery,
  };
}
