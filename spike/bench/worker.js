// SPIKE: Web Worker wrapper around core.js.
import { run } from "/core.js";

self.onmessage = async () => {
  try {
    self.postMessage({ ok: true, result: await run() });
  } catch (error) {
    self.postMessage({ ok: false, error: String(error?.stack ?? error) });
  }
};
