import { test } from "node:test";
import assert from "node:assert/strict";
import { callAgent, checkCaps, capsFromEnv, mapError, loadDiscovery, paidFetch } from "../src/agent.ts";

test("caps: per-call and session", () => {
  const c = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "0.04" } as any);
  assert.throws(() => checkCaps(c, 0.10), /MAX_PAYMENT_USD/);
  checkCaps(c, 0.03); c.spentUsd = 0.03;
  assert.throws(() => checkCaps(c, 0.03), /Session spend cap/);
});
test("error mapping", () => {
  assert.match(mapError(new Error("insufficient funds")), /Insufficient/);
  assert.match(mapError(new Error("fetch failed")), /unreachable/);
});
test("free tool without key, mocked agent", async () => {
  const mock = async () => new Response(JSON.stringify({ city: "London" }), { status: 200 });
  assert.deepEqual(await callAgent("/sample", { fetchFn: mock as any }), { city: "London" });
});
test("404 graceful", async () => {
  const mock = async () => new Response("no", { status: 404 });
  const r: any = await callAgent("/scoreboard", { fetchFn: mock as any });
  assert.equal(r.available, false);
});
test("paid without key errors clearly", async () => {
  await assert.rejects(() => callAgent("/briefing?city=NYC", { paid: true, priceUsd: 0.01, env: {} as any }), /WEATHER_AGENT_PRIVATE_KEY/);
});
test("price above per-call cap is refused without signing", async () => {
  const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  let fetchCalls = 0;
  const mock = async () => { fetchCalls++; return new Response("{}", { status: 200 }); };
  const caps = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "1.00" } as any);
  await assert.rejects(
    () => callAgent("/briefing?city=NYC", { paid: true, priceUsd: 0.10, caps, env: { WEATHER_AGENT_PRIVATE_KEY: key } as any, fetchFn: mock as any }),
    /MAX_PAYMENT_USD/,
  );
  assert.equal(fetchCalls, 0, "refused before any fetch, so nothing was signed");
  assert.equal(caps.spentUsd, 0);
});
test("parallel paid calls cannot exceed the session cap", async () => {
  const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const mock = async () => { await new Promise((r) => setTimeout(r, 20)); return new Response(JSON.stringify({ ok: true }), { status: 200 }); };
  const caps = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "0.04" } as any);
  const opts = { paid: true, priceUsd: 0.03, caps, env: { WEATHER_AGENT_PRIVATE_KEY: key } as any, fetchFn: mock as any };
  const results = await Promise.allSettled([callAgent("/briefing?city=NYC", opts), callAgent("/briefing?city=London", opts)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.equal(caps.spentUsd, 0.03);
});
test("reservation is refunded when the call fails before payment is sent", async () => {
  const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const mock = async () => { throw new Error("fetch failed"); };
  const caps = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "1.00" } as any);
  await assert.rejects(
    () => callAgent("/briefing?city=NYC", { paid: true, priceUsd: 0.01, caps, env: { WEATHER_AGENT_PRIVATE_KEY: key } as any, fetchFn: mock as any }),
    /unreachable/,
  );
  assert.equal(caps.spentUsd, 0);
});
test("reservation is kept when the call fails after payment is sent", async () => {
  const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const challenge = { x402Version: 2, error: "Payment required",
    resource: { url: "https://x402-weather-agent.onrender.com/briefing?city=NYC", description: "briefing", mimeType: "application/json" },
    accepts: [{ scheme: "exact", network: "eip155:42220", amount: "10000",
      asset: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
      payTo: "0x604052C4C5E1b179B24F470aC9eBdFcC2E8ADc51", maxTimeoutSeconds: 300,
      extra: { name: "Tether USD", version: "1" } }] };
  const mock = async (input: any, init?: any) => {
    const h = new Headers(init?.headers ?? input?.headers);
    if (!h.has("payment-signature") && !h.has("x-payment"))
      return new Response(JSON.stringify(challenge), { status: 402, headers: { "content-type": "application/json", "payment-required": Buffer.from(JSON.stringify(challenge)).toString("base64") } });
    throw new Error("fetch failed");
  };
  const caps = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "1.00" } as any);
  await assert.rejects(
    () => callAgent("/briefing?city=NYC", { paid: true, priceUsd: 0.01, caps, env: { WEATHER_AGENT_PRIVATE_KEY: key } as any, fetchFn: mock as any }),
  );
  assert.equal(caps.spentUsd, 0.01, "payment may have settled, spend stays counted");
});
test("discovery fallback on failure", async () => {
  const d = await loadDiscovery((async () => { throw new Error("down"); }) as any);
  assert.ok(d.resources.length >= 2);
});
test("paid path signs with throwaway empty key (mock 402 then capture header)", async () => {
  // Well-known Hardhat test key, empty wallet, never funded.
  const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  let seenHeader = "";
  const challenge = { x402Version: 2, error: "Payment required",
    resource: { url: "https://x402-weather-agent.onrender.com/briefing?city=NYC", description: "briefing", mimeType: "application/json" },
    accepts: [{ scheme: "exact", network: "eip155:42220", amount: "10000",
      asset: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
      payTo: "0x604052C4C5E1b179B24F470aC9eBdFcC2E8ADc51", maxTimeoutSeconds: 300,
      extra: { name: "Tether USD", version: "1" } }] };
  const mock = async (input: any, init?: any) => {
    const h = new Headers(init?.headers ?? input?.headers);
    seenHeader = h.get("payment-signature") ?? h.get("x-payment") ?? "";
    if (!seenHeader) return new Response(JSON.stringify(challenge), { status: 402, headers: { "content-type": "application/json", "payment-required": Buffer.from(JSON.stringify(challenge)).toString("base64") } });
    return new Response(JSON.stringify({ city: "NYC" }), { status: 200 });
  };
  const f = paidFetch({ WEATHER_AGENT_PRIVATE_KEY: key } as any, mock as any, 0.05);
  const r = await f("https://x402-weather-agent.onrender.com/briefing?city=NYC");
  assert.equal(r.status, 200);
  assert.ok(seenHeader.length > 50, "payment header signed");
});
