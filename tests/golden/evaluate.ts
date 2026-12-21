// Scoring the golden set: recall and precision at a threshold.

import type { SearchEngine } from "../../src/search/engine.ts";
import type { GoldenCategory, GoldenQuery } from "./queries.ts";

export interface Hit {
  id: string;
  name: string;
  score: number;
  field: string;
  text: string;
}

export interface GoldenRun {
  query: GoldenQuery;
  /** Every result scoring at least LOWEST, best first. */
  hits: Hit[];
  ms: number;
}

/** Results below this are never interesting for tuning. */
const LOWEST = 40;

/** Run every golden query once; metrics at any threshold come from these runs. */
export function runGolden(engine: SearchEngine, queries: readonly GoldenQuery[]): GoldenRun[] {
  return queries.map((query) => {
    const r = engine.search(query.q, { minScore: LOWEST, limit: 2000 });
    return {
      query,
      ms: r.ms,
      hits: r.results.map((x) => ({
        id: x.entity.id,
        name: x.entity.name,
        score: x.score,
        field: x.match.field,
        text: x.match.text,
      })),
    };
  });
}

export interface Miss {
  q: string;
  category: GoldenCategory;
  id: string;
  /** Best score the entity got (0 if not returned at all) and its rank. */
  score: number;
  rank: number | null;
}

export interface FalsePositive {
  q: string;
  category: GoldenCategory;
  hit: Hit;
}

export interface GoldenMetrics {
  threshold: number;
  /** Expected (query, entity) pairs found at or above the threshold. */
  recall: number;
  found: number;
  expected: number;
  /** Of all results at or above the threshold, the share that are expected or accepted. */
  precision: number;
  truePositives: number;
  falsePositives: number;
  /** Queries whose first result is an expected entity (positives only). */
  top1: number;
  /** Negative queries with any result at or above the threshold. */
  negativesHit: number;
  negatives: number;
  byCategory: Record<string, { recall: number; found: number; expected: number }>;
  misses: Miss[];
  falsePositiveList: FalsePositive[];
}

export function goldenMetrics(runs: readonly GoldenRun[], threshold: number): GoldenMetrics {
  let found = 0;
  let expected = 0;
  let tp = 0;
  let fp = 0;
  let top1 = 0;
  let positives = 0;
  let negatives = 0;
  let negativesHit = 0;
  const byCategory: GoldenMetrics["byCategory"] = {};
  const misses: Miss[] = [];
  const falsePositiveList: FalsePositive[] = [];

  for (const { query, hits } of runs) {
    const above = hits.filter((h) => h.score >= threshold);
    const ok = new Set([...query.expect, ...(query.accept ?? [])]);
    const cat = byCategory[query.category] ?? { recall: 0, found: 0, expected: 0 };
    byCategory[query.category] = cat;
    if (query.expect.length === 0) {
      negatives++;
      if (above.length) negativesHit++;
    } else {
      positives++;
      if (above[0] && query.expect.includes(above[0].id)) top1++;
    }
    for (const id of query.expect) {
      expected++;
      cat.expected++;
      const rank = hits.findIndex((h) => h.id === id);
      const score = rank >= 0 ? (hits[rank]?.score ?? 0) : 0;
      if (score >= threshold) {
        found++;
        cat.found++;
      } else {
        misses.push({
          q: query.q,
          category: query.category,
          id,
          score,
          rank: rank >= 0 ? rank + 1 : null,
        });
      }
    }
    for (const hit of above) {
      if (query.expect.includes(hit.id)) tp++;
      else if (!ok.has(hit.id)) {
        fp++;
        falsePositiveList.push({ q: query.q, category: query.category, hit });
      }
    }
  }
  for (const c of Object.values(byCategory)) c.recall = c.expected ? c.found / c.expected : 1;
  return {
    threshold,
    recall: expected ? found / expected : 1,
    found,
    expected,
    precision: tp + fp ? tp / (tp + fp) : 1,
    truePositives: tp,
    falsePositives: fp,
    top1: positives ? top1 / positives : 1,
    negativesHit,
    negatives,
    byCategory,
    misses,
    falsePositiveList,
  };
}
