#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { callAgent, capsFromEnv, CITIES, MARKET_CITIES, loadDiscovery, BASE } from "./agent.js";
import { autoTools, marketSignalPath } from "./tools.js";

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

server.tool("signal_weather_markets",
  `Paid ($${priceOf("/signal/weather-markets", 0.05)} x402, auto-paid): Weather Agent vs Market for every active Polymarket highest-temperature market (14 cities, today and the next two days): the agent's probability per outcome, the market's implied probability and the edge. Not financial advice. Not affiliated with Polymarket.`,
  {},
  async () => guard(() => callAgent("/signal/weather-markets", { paid: true, priceUsd: priceOf("/signal/weather-markets", 0.05), caps })));

server.tool("get_market_signal",
  `Paid ($${priceOf("/signal/{marketId}", 0.02)} x402, auto-paid): Weather Agent vs Market for one Polymarket temperature market, by its event slug (e.g. highest-temperature-in-nyc-on-december-14-2026): the agent's probability per outcome, the market's implied probability and the edge. Not financial advice. Not affiliated with Polymarket.`,
  { marketId: z.string().min(1).describe("Polymarket event slug, e.g. highest-temperature-in-nyc-on-december-14-2026") },
  async ({ marketId }) => guard(() => callAgent(marketSignalPath(marketId), { paid: true, priceUsd: priceOf("/signal/{marketId}", 0.02), caps })));

server.tool("scoreboard", "Free: Weather Agent vs Market scoreboard of the agent's market calls (agent vs market probabilities at snapshot time, Brier scores, running totals).", {},
  async () => guard(() => callAgent("/scoreboard")));

server.tool("list_cities", "Free: cities covered by the briefing and market brief tools, from live discovery.", {},
  async () => text({ briefingCities: discovery.cities ?? CITIES, marketCities: discovery.marketCities ?? MARKET_CITIES, base: BASE, identity: "ERC-8004 #10170 on Celo" }));

// Any new paid GET resource in discovery becomes a tool automatically.
// Templated paths (e.g. /signal/{marketId}) are skipped; they get explicit tools above.
for (const t of autoTools(discovery)) {
  server.tool(t.name, `Paid ($${t.price} x402, auto-paid): ${t.description}`,
    { city: z.string().optional() },
    async ({ city }) => guard(() => callAgent(city ? `${t.path}?city=${encodeURIComponent(city)}` : t.path, { paid: true, priceUsd: t.price, caps })));
}

await server.connect(new StdioServerTransport());
