import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDiscovery, FALLBACK } from "../src/agent.ts";

test("discovery times out and falls back to the built-in list", async () => {
  let sawSignal = false;
  const hang = ((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
    sawSignal = !!init?.signal;
    init?.signal?.addEventListener("abort", () => rej(init.signal!.reason));
  })) as typeof fetch;
  const t0 = Date.now();
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout's timer is unref'd; a real socket would hold the loop open
  const d = await loadDiscovery(hang, 200);
  clearTimeout(keepAlive);
  assert.ok(sawSignal, "fetch gets an abort signal");
  assert.ok(Date.now() - t0 < 3000, "returns promptly");
  assert.equal(d, FALLBACK);
});
