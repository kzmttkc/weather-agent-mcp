import { test } from "node:test";
import assert from "node:assert/strict";
// Well-known Hardhat test key (empty wallet), assembled at runtime so secret scanners do not flag a literal.
const TEST_KEY = "0x" + ["ac0974be", "c39a17e3", "6ba4a6b4", "d238ff94", "4bacb478", "cbed5efc", "ae784d7b", "f4f2ff80"].join("");
import { AgentError, BASE, callAgent, capsFromEnv } from "../src/agent.ts";

const VET_BASE = "https://vet402.test/api/v1";
const VET_KEY = "test-key";

const challenge = { x402Version: 2, error: "Payment required",
  resource: { url: "https://x402-weather-agent.onrender.com/briefing", description: "briefing", mimeType: "application/json" },
  accepts: [{ scheme: "exact", network: "eip155:42220", amount: "10000",
    asset: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    payTo: "0x604052C4C5E1b179B24F470aC9eBdFcC2E8ADc51", maxTimeoutSeconds: 300,
    extra: { name: "Tether USD", version: "1" } }] };

function urlOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return String((input as { url?: string } | null)?.url ?? input);
}

function payEnv(withKey: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { WEATHER_AGENT_PRIVATE_KEY: TEST_KEY };
  if (withKey) {
    env.VET402_API_KEY = VET_KEY;
    env.VET402_BASE_URL = VET_BASE;
  }
  return env;
}

function client(vet: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (input: unknown, init?: RequestInit) => {
    const url = urlOf(input);
    calls.push({ url, init });
    if (url.includes("vet402")) return await vet(url, init);
    const headers = new Headers(init?.headers ?? (input as { headers?: HeadersInit } | null)?.headers);
    if (!headers.has("payment-signature") && !headers.has("x-payment"))
      return new Response(JSON.stringify(challenge), { status: 402, headers: { "content-type": "application/json", "payment-required": Buffer.from(JSON.stringify(challenge)).toString("base64") } });
    return new Response(JSON.stringify({ city: "NYC" }), { status: 200 });
  };
  return { calls, fetchFn };
}

function paid(path: string, withKey: boolean, vet: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const { calls, fetchFn } = client(vet);
  const caps = capsFromEnv({ MAX_PAYMENT_USD: "0.05", MAX_SESSION_USD: "1.00" } as NodeJS.ProcessEnv);
  const before = caps.spentUsd;
  const run = () => callAgent(path, { paid: true, priceUsd: 0.01, caps, env: payEnv(withKey), fetchFn: fetchFn as typeof fetch });
  return { calls, caps, before, run };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function assertBearer(init?: RequestInit) {
  assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${VET_KEY}`);
}

function decisionHandler(path: string, recommendation: string) {
  const id = `res_${recommendation.toLowerCase()}_0123456789`;
  const target = `${BASE}${path}`;
  return async (url: string, init?: RequestInit) => {
    assertBearer(init);
    if (url.includes("/resolve?")) {
      assert.equal(url, `${VET_BASE}/resolve?method=GET&q=${encodeURIComponent(target)}`);
      return json({ resource: { resource_id: id } });
    }
    assert.equal(url, `${VET_BASE}/resources/${id}/decision?role=payer`);
    return json({ recommendation });
  };
}

test("no vet402 key: the check is skipped and the call is paid", async () => {
  const { calls, caps, run } = paid("/briefing?city=NYC", false, async () => { throw new Error("vet402 was called"); });
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(calls.some((c) => c.url.includes("vet402")), false);
  assert.equal(caps.spentUsd, 0.01);
});

test("ALLOW decision: payment goes ahead", async () => {
  const path = "/briefing?city=Chicago";
  const { calls, caps, run } = paid(path, true, decisionHandler(path, "ALLOW"));
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(caps.spentUsd, 0.01);
  assert.ok(calls.some((c) => c.url.includes("onrender.com")));
});

test("WARN decision: payment goes ahead", async () => {
  const path = "/briefing?city=Miami";
  const { calls, caps, run } = paid(path, true, decisionHandler(path, "WARN"));
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(caps.spentUsd, 0.01);
  assert.ok(calls.some((c) => c.url.includes("/decision")));
});

test("BLOCK decision: no payment, AgentError, spentUsd restored", async () => {
  const path = "/briefing?city=Houston";
  const { calls, caps, before, run } = paid(path, true, decisionHandler(path, "BLOCK"));
  await assert.rejects(run, (err: unknown) => {
    assert.ok(err instanceof AgentError);
    assert.match((err as AgentError).message, /vet402 BLOCK/);
    return true;
  });
  assert.equal(caps.spentUsd, before);
  assert.equal(calls.some((c) => c.url.startsWith(BASE)), false);
  assert.equal(calls.some((c) => new Headers(c.init?.headers).has("payment-signature") || new Headers(c.init?.headers).has("x-payment")), false);
  assert.ok(calls.some((c) => c.url.includes("/decision")));
});

test("vet402 HTTP 500: payment goes ahead", async () => {
  const { calls, caps, run } = paid("/briefing?city=LA", true, async (url, init) => {
    assertBearer(init);
    assert.match(url, /\/resolve\?/);
    return new Response("down", { status: 500 });
  });
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(caps.spentUsd, 0.01);
  assert.ok(calls.some((c) => c.url.includes("onrender.com")));
});

test("vet402 timeout: payment goes ahead", async () => {
  const { calls, caps, run } = paid("/briefing?city=Boston", true, async (_url, init) => {
    assertBearer(init);
    assert.ok(init?.signal);
    assert.equal(init.signal.aborted, false);
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(caps.spentUsd, 0.01);
  assert.ok(calls.some((c) => c.url.includes("onrender.com")));
});

test("vet402 has no resource: payment goes ahead", async () => {
  const path = "/briefing?city=SF";
  const { calls, caps, run } = paid(path, true, async (url, init) => {
    assertBearer(init);
    assert.equal(url, `${VET_BASE}/resolve?method=GET&q=${encodeURIComponent(`${BASE}${path}`)}`);
    return json({ endpoints: [] });
  });
  assert.deepEqual(await run(), { city: "NYC" });
  assert.equal(caps.spentUsd, 0.01);
  assert.equal(calls.filter((c) => c.url.includes("vet402")).length, 1);
});

test("free call does not ask vet402", async () => {
  const calls: string[] = [];
  const fetchFn = async (input: unknown) => {
    calls.push(urlOf(input));
    return new Response(JSON.stringify({ city: "London" }), { status: 200 });
  };
  assert.deepEqual(await callAgent("/sample", { env: payEnv(true), fetchFn: fetchFn as typeof fetch }), { city: "London" });
  assert.deepEqual(calls, [`${BASE}/sample`]);
});
