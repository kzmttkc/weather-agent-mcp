import { test } from "node:test";
import assert from "node:assert/strict";
import { autoTools, isTemplated, marketSignalPath } from "../src/tools.ts";

const B = "https://agent.example";
const res = (path: string, amount: string) => ({ resource: `${B}${path}`, description: path, accepts: [{ amount, asset: "0x0" }] });

test("templated paths are detected raw and URL-encoded", () => {
  assert.ok(isTemplated(`${B}/signal/{marketId}`));
  assert.ok(isTemplated("/signal/%7BmarketId%7D"));
  assert.ok(!isTemplated("/signal/weather-markets"));
});

test("auto tools skip templated and hand-written paths", () => {
  const tools = autoTools({ freeResources: [], resources: [
    res("/briefing", "10000"), res("/market-brief", "30000"), res("/signal/weather-markets", "50000"),
    res("/signal/{marketId}", "20000"), res("/new-thing", "40000"),
  ] });
  assert.deepEqual(tools.map((t) => t.name), ["new_thing"]);
  assert.equal(tools[0].price, 0.04);
  assert.ok(!tools.some((t) => /7B|marketId/i.test(t.name)));
});

test("market signal path encodes the id", () => {
  assert.equal(marketSignalPath("highest-temperature-in-nyc-on-december-14-2026"), "/signal/highest-temperature-in-nyc-on-december-14-2026");
  assert.equal(marketSignalPath("a/b?c"), "/signal/a%2Fb%3Fc");
});
