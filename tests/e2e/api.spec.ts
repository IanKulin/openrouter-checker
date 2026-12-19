import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  APP_KEY,
  CACHE_MS,
  INTERVAL_MS,
  OR_KEY,
  sleep,
} from "./helpers/env.ts";
import { stub } from "./helpers/stub-client.ts";

const auth = { Authorization: `Bearer ${APP_KEY}` };
const pub = (r: APIRequestContext, id: string) => r.get(`/v1/${id}`);
const priv = (
  r: APIRequestContext,
  id: string,
  headers: Record<string, string> = auth,
) => r.get(`/v1/private/${id}`, { headers });
// Let the cached catalogue ID set expire so catalogue changes are seen.
const settle = () => sleep(CACHE_MS + 150);
const staleOut = () => sleep(INTERVAL_MS + 200);

test.beforeEach(async () => {
  await stub.reset();
  await settle();
});

test("1/4/5: public lookup returns documented fields, never probes, inference UNKNOWN", async ({
  request,
}) => {
  await stub.set({ catalogue: ["e2e/shape"], counts: { "e2e/shape": 3 } });
  const res = await pub(request, "e2e/shape");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(Object.keys(body).sort()).toEqual([
    "company",
    "inference",
    "inference_checked_at",
    "model",
    "providers",
    "status",
    "status_checked_at",
  ]);
  expect(body).toMatchObject({
    company: "e2e",
    model: "shape",
    status: "UP",
    inference: "UNKNOWN",
    inference_checked_at: null,
    providers: 3,
  });
  expect(new Date(body.status_checked_at).toISOString()).toBe(
    body.status_checked_at,
  );
  expect((await stub.counts()).probe).toBe(0);
});

test("2/3: fresh catalogue is not refetched; stale one is", async ({
  request,
}) => {
  await stub.set({ catalogue: ["e2e/fresh"], counts: { "e2e/fresh": 1 } });
  await pub(request, "e2e/fresh");
  await pub(request, "e2e/fresh");
  await pub(request, "e2e/fresh");
  expect(await stub.counts()).toEqual({ catalogue: 1, endpoints: 1, probe: 0 });

  await staleOut();
  await pub(request, "e2e/fresh");
  const c = await stub.counts();
  expect(c.endpoints).toBe(2);
  expect(c.probe).toBe(0);
});

test("6: private without a valid key is 401 and touches nothing upstream", async ({
  request,
}) => {
  await stub.set({ catalogue: ["e2e/locked"], counts: { "e2e/locked": 1 } });
  for (const headers of [
    {} as Record<string, string>,
    { Authorization: "Bearer wrong" },
    { Authorization: `Basic ${APP_KEY}` },
  ]) {
    const res = await priv(request, "e2e/locked", headers);
    expect(res.status()).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  }
  expect(await stub.counts()).toEqual({ catalogue: 0, endpoints: 0, probe: 0 });
});

test("7/8: probe only when stale; result shared with the public endpoint", async ({
  request,
}) => {
  await stub.set({ catalogue: ["e2e/probe"], counts: { "e2e/probe": 2 } });
  const a = await (await priv(request, "e2e/probe")).json();
  expect(a).toMatchObject({ status: "UP", inference: "UP" });
  await priv(request, "e2e/probe");
  expect((await stub.counts()).probe).toBe(1);

  const shared = await (await pub(request, "e2e/probe")).json();
  expect(shared).toMatchObject({ status: "UP", inference: "UP" });
  expect(shared.inference_checked_at).toBe(a.inference_checked_at);
  expect((await stub.counts()).probe).toBe(1);

  await staleOut();
  const stale = await (await pub(request, "e2e/probe")).json();
  expect(stale.inference).toBe("UNKNOWN");
  expect(stale.inference_checked_at).toBe(a.inference_checked_at); // reported as stored
  await priv(request, "e2e/probe");
  expect((await stub.counts()).probe).toBe(2);
});

test("9: failed probe → inference DOWN and status DOWN, visible publicly", async ({
  request,
}) => {
  const modes = ["fail", "empty", "slow"] as const;
  await stub.set({
    catalogue: modes.map((m) => `e2e/bad-${m}`),
    counts: Object.fromEntries(modes.map((m) => [`e2e/bad-${m}`, 4])),
    inference: Object.fromEntries(modes.map((m) => [`e2e/bad-${m}`, m])),
  });
  for (const mode of ["fail", "empty", "slow"]) {
    const id = `e2e/bad-${mode}`;
    const res = await priv(request, id);
    expect(res.status(), mode).toBe(200);
    expect(await res.json(), mode).toMatchObject({
      status: "DOWN",
      inference: "DOWN",
      providers: 4,
    });
    expect(await (await pub(request, id)).json(), mode).toMatchObject({
      status: "DOWN",
      inference: "DOWN",
    });
  }
});

test("10: zero providers, delisted, and never-seen models", async ({
  request,
}) => {
  await stub.set({
    catalogue: ["e2e/zero", "e2e/gone"],
    counts: { "e2e/zero": 0, "e2e/gone": 2 },
  });
  expect(await (await pub(request, "e2e/zero")).json()).toMatchObject({
    status: "DOWN",
    providers: 0,
  });
  expect(await (await pub(request, "e2e/gone")).json()).toMatchObject({
    status: "UP",
    providers: 2,
  });

  // Never seen and absent: 404, public and private, nothing created or probed.
  await stub.resetCounts();
  for (const res of [
    await pub(request, "e2e/ghost"),
    await priv(request, "e2e/ghost"),
  ]) {
    expect(res.status()).toBe(404);
    expect(await res.json()).toMatchObject({ error: "model_not_found" });
  }
  expect(await (await request.get("/models")).text()).not.toContain("ghost");
  const c = await stub.counts();
  expect(c.endpoints).toBe(0);
  expect(c.probe).toBe(0);

  // Delist a known model: 200 DOWN, 0 providers, and even private never probes it.
  await stub.set({ catalogue: ["e2e/zero"] });
  await staleOut();
  await stub.resetCounts();
  for (const res of [
    await pub(request, "e2e/gone"),
    await priv(request, "e2e/gone"),
  ]) {
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "DOWN", providers: 0 });
  }
  expect((await stub.counts()).probe).toBe(0);
});

test("11: OpenRouter outage is UNKNOWN (not DOWN); our-side errors are 500 and record nothing", async ({
  request,
}) => {
  await stub.set({ catalogue: ["e2e/flaky"], counts: { "e2e/flaky": 2 } });
  const first = await (await pub(request, "e2e/flaky")).json();
  expect(first.status).toBe("UP");

  // Catalogue 5xx
  await staleOut();
  await stub.set({ catalogueFail: 503 });
  const res = await pub(request, "e2e/flaky");
  expect(res.status()).toBe(200);
  let body = await res.json();
  expect(body).toMatchObject({ status: "UNKNOWN", providers: 2 });
  expect(body.status_checked_at).toBe(first.status_checked_at);

  // Endpoints 5xx
  await stub.set({ catalogueFail: null, endpointsFail: 500 });
  await sleep(1200); // past failure backoff
  body = await (await pub(request, "e2e/flaky")).json();
  expect(body).toMatchObject({ status: "UNKNOWN" });
  expect(body.status_checked_at).toBe(first.status_checked_at);

  // Probe 401 / 402 from OpenRouter: our problem → 500, generic body, nothing recorded.
  await stub.set({ endpointsFail: null });
  await sleep(1200);
  for (const code of [401, 402]) {
    await stub.set({ authFail: code });
    const res = await priv(request, "e2e/flaky");
    expect(res.status()).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ error: "upstream_config" });
    expect(text).not.toContain("secret upstream text");
    expect(text).not.toContain(OR_KEY);
    expect(text).not.toContain(APP_KEY);
  }
  // The public endpoint never probes, so it is unaffected.
  expect((await pub(request, "e2e/flaky")).status()).toBe(200);

  // Recovery: stored data was untouched throughout.
  await stub.set({ authFail: null });
  await sleep(1200);
  body = await (await pub(request, "e2e/flaky")).json();
  expect(body.status).toBe("UP");
});

test("400/404: errors are JSON under /v1 and HTML elsewhere", async ({
  request,
}) => {
  for (const path of ["/v1/private/x", "/v1/a/b%20c", "/v1/a/b..c"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_model_id" });
  }
  const unknown = await request.get("/v1/onlyone");
  expect(unknown.status()).toBe(404);
  expect(await unknown.json()).toMatchObject({ error: "not_found" });

  const html = await request.get("/definitely-not-a-page");
  expect(html.status()).toBe(404);
  expect(html.headers()["content-type"]).toContain("text/html");
  expect(await html.text()).toContain("Page not found");
});

test("security headers present", async ({ request }) => {
  const res = await request.get("/health");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
});
