import type { Discovery } from "./agent.js";

/** Paths that have a hand-written tool in index.ts and are skipped by auto generation. */
export const EXPLICIT_PATHS = ["/briefing", "/market-brief", "/signal/weather-markets"];

/** True for templated discovery resources such as `/signal/{marketId}` (raw or URL-encoded). */
export function isTemplated(resourceOrPath: string): boolean {
  return /\{[^}]*\}|%7B[^%]*%7D/i.test(resourceOrPath);
}

export interface AutoTool { name: string; path: string; price: number; description: string }

/** Paid discovery resources that become generic tools: not hand-written and not templated. */
export function autoTools(discovery: Discovery): AutoTool[] {
  const out: AutoTool[] = [];
  for (const r of discovery.resources) {
    if (isTemplated(r.resource)) continue;
    let path: string;
    try { path = new URL(r.resource).pathname; } catch { continue; }
    if (EXPLICIT_PATHS.includes(path) || isTemplated(path)) continue;
    const name = path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "resource";
    const price = r.accepts?.[0]?.amount ? Number(r.accepts[0].amount) / 1e6 : 0;
    out.push({ name, path, price, description: r.description ?? path });
  }
  return out;
}

/** Path for the per-market signal endpoint, `/signal/:marketId`. */
export const marketSignalPath = (marketId: string) => `/signal/${encodeURIComponent(marketId)}`;
