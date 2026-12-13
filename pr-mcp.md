Non-payment fixes from the 2026-12-13 review. In `src/agent.ts` only `loadDiscovery` changed (the timeout). The paid block of `callAgent` and `test/agent.test.ts` are untouched so this doesn't conflict with #1.

- **npm name:** renamed to `@pedieth/weather-agent-mcp` in package.json, server.json and the lockfile, and added `"mcpName": "io.github.pedieth/weather-agent-mcp"`. The unscoped `weather-agent-mcp` on npm belongs to another publisher. Nothing is published by this PR.
- **Signal tools:** auto tool generation now skips templated paths like `/signal/{marketId}`, which used to make a broken `signal_7BmarketId_7D` tool. Added `get_market_signal({marketId})` → `/signal/:marketId` at $0.02. `signal_weather_markets` is now its own tool with no inputs, since the endpoint ignores `city`. Both call the existing `callAgent` paid helper unchanged.
- **Startup hang:** the discovery fetch uses `AbortSignal.timeout(5000)` and falls back to the built-in list.
- **Docs:** the README lists the signal tools ($0.05, $0.02). The scoreboard row and the tool description no longer say it isn't live.
- **CI flake:** `test/integration.test.ts` now spawns the server against a local mock agent (`WEATHER_AGENT_URL`) instead of the live Render instance. It also checks the new tools and that no templated tool leaks.

New `src/tools.ts` (pure helpers) with `test/tools.test.ts` and `test/discovery.test.ts`.

Local results: tsc build and typecheck clean. Tests 11/11 passed. The existing "paid path signs" test was skipped locally because it needs the real x402/viem signing libraries, which weren't installed here. CI installs them and runs it.
