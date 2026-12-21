// The enabled dataset adapters. Add a dataset by writing an adapter in
// pipeline/datasets/<id>/ and listing it here.

import { ofacSdn } from "./ofac-sdn/adapter.ts";
import type { DatasetAdapter } from "./types.ts";

export const adapters: readonly DatasetAdapter[] = [ofacSdn];

export function getAdapter(id: string): DatasetAdapter {
  const adapter = adapters.find((a) => a.id === id);
  if (!adapter) {
    throw new Error(`Unknown dataset "${id}". Known: ${adapters.map((a) => a.id).join(", ")}`);
  }
  return adapter;
}
