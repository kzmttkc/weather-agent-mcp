import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("MCP stdio: list tools and call free tool against live agent", async () => {
  const transport = new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } as Record<string, string> });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ["get_weather_briefing", "get_market_brief", "sample_briefing", "agent_status", "scoreboard", "list_cities"])
    assert.ok(names.includes(n), `missing ${n}`);
  const r: any = await client.callTool({ name: "sample_briefing", arguments: {} });
  assert.match(r.content[0].text, /London/);
  await client.close();
});
