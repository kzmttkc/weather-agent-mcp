#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { callAgent, capsFromEnv, CITIES, MARKET_CITIES, loadDiscovery, BASE } from "./agent.js";

const caps = capsFromEnv();
const discovery = await loadDiscovery();
const server = new McpServer({ name: "weather-agent-mcp", version: "1.0.0" });
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const guard = async (fn: () => Promise<unknown>) => {
  try { return text(await fn()); }
  catch (e) { return { content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true }; }
};
const priceOf = (path: string, fallback: number) => {
  const r = discovery.resources.find((x) => x.resource.endsWith(path));
  const amt = r?.accepts?.[0]?.amount;
  return amt ? Number(amt) / 1e6 : fallback;
};

server.tool("get_weather_briefing",
  `Paid ($${priceOf("/briefing", 0.01)} x402 USDT/USDC on Celo, auto-paid): two-day weather briefing for one city. Powered by x402 Weather Agent, ERC-8004 #10170.`,
  { city: z.enum(CITIES).default("NYC").describe("City name") },
  async ({ city }) => guard(() => callAgent(`/briefing?city=${encodeURIComponent(city)}`, { paid: true, priceUsd: priceOf("/briefing", 0.01), caps })));

server.tool("get_market_brief",
  `Paid ($${priceOf("/market-brief", 0.03)} x402, auto-paid): Polymarket highest-temperature market brief with observed METAR high, forecast high and bracket prices. Informational only, not financial advice.`,
  { city: z.enum(MARKET_CITIES).default("NYC") },
  async ({ city }) => guard(() => callAgent(`/market-brief?city=${encodeURIComponent(city)}`, { paid: true, priceUsd: priceOf("/market-brief", 0.03), caps })));

server.tool("sample_briefing", "Free sample London weather briefing, same shape as the paid briefing. No wallet needed.", {},
  async () => guard(() => callAgent("/sample")));

server.tool("agent_status", "Free: agent wallet, ERC-8004 #10170 identity, session and daily job status.", {},
  async () => guard(() => callAgent("/status")));

server.tool("scoreboard", "Free scoreboard of the agent's market calls, when available. Returns a clear note if not live yet.", {},
  async () => guard(() => callAgent("/scoreboard")));

server.tool("list_cities", "Free: cities covered by the briefing and market brief tools, from live discovery.", {},
  async () => text({ briefingCities: discovery.cities ?? CITIES, marketCities: discovery.marketCities ?? MARKET_CITIES, base: BASE, identity: "ERC-8004 #10170 on Celo" }));

// Any new paid GET resource in discovery becomes a tool automatically.
for (const r of discovery.resources) {
  const path = new URL(r.resource).pathname;
  if (["/briefing", "/market-brief"].includes(path)) continue;
  const name = path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "resource";
  const price = r.accepts?.[0]?.amount ? Number(r.accepts[0].amount) / 1e6 : 0;
  server.tool(name, `Paid ($${price} x402, auto-paid): ${r.description ?? path}`,
    { city: z.string().optional() },
    async ({ city }) => guard(() => callAgent(city ? `${path}?city=${encodeURIComponent(city)}` : path, { paid: true, priceUsd: price, caps })));
}

await server.connect(new StdioServerTransport());
