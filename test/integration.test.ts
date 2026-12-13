import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Local mock of the agent, so CI never depends on the live (cold-starting) Render instance.
function mockAgent() {
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const paid = (path: string, amount: string) => ({ resource: `${base}${path}`, method: "GET", description: path,
      accepts: [{ scheme: "exact", network: "eip155:42220", amount, asset: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", payTo: "0x604052C4C5E1b179B24F470aC9eBdFcC2E8ADc51", maxTimeoutSeconds: 300 }] });
    const json = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/.well-known/x402") return json(200, {
      resources: [paid("/briefing", "10000"), paid("/market-brief", "30000"), paid("/signal/weather-markets", "50000"), paid("/signal/{marketId}", "20000")],
      freeResources: [{ resource: `${base}/sample` }, { resource: `${base}/status` }, { resource: `${base}/scoreboard` }],
      cities: ["NYC", "London"], marketCities: ["NYC"],
    });
    if (req.url === "/sample") return json(200, { city: "London", unit: "C", sample: true });
    json(404, { error: "not found" });
  });
  return new Promise<{ url: string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() })));
}

test("MCP stdio: list tools and call free tool against a mocked agent", async () => {
  const agent = await mockAgent();
  const env = { ...process.env, WEATHER_AGENT_URL: agent.url } as Record<string, string>;
  delete env.WEATHER_AGENT_PRIVATE_KEY;
  const transport = new StdioClientTransport({ command: "node", args: ["dist/index.js"], env });
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["get_weather_briefing", "get_market_brief", "signal_weather_markets", "get_market_signal", "sample_briefing", "agent_status", "scoreboard", "list_cities"])
      assert.ok(names.includes(n), `missing ${n}`);
    assert.ok(!names.some((n) => /7B|marketId/i.test(n)), `templated tool leaked: ${names.join(",")}`);
    const sig = tools.find((t) => t.name === "signal_weather_markets")!;
    assert.deepEqual(Object.keys(sig.inputSchema.properties ?? {}), [], "signal_weather_markets takes no input");
    const one = tools.find((t) => t.name === "get_market_signal")!;
    assert.deepEqual(Object.keys(one.inputSchema.properties ?? {}), ["marketId"]);
    assert.match(one.description ?? "", /\$0\.02/);
    assert.match(sig.description ?? "", /\$0\.05/);
    const r: any = await client.callTool({ name: "sample_briefing", arguments: {} });
    assert.match(r.content[0].text, /London/);
  } finally {
    await client.close();
    agent.close();
  }
});
