import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { closeDbs, dbGetModel, dbListModels, openDbs } from "../../src/db.ts";
import { createChecker } from "../../src/services/model-checker.ts";
import {
  OurSideError,
  UpstreamError,
  type OpenRouterClient,
} from "../../src/services/openrouter.ts";
import { deriveView } from "../../src/services/status.ts";

const INTERVAL = 300_000;
let clock = Date.parse("2026-12-19T12:00:00.000Z");

interface Fake extends OpenRouterClient {
  catalogue: Set<string>;
  counts: Record<string, number>;
  calls: { catalogue: number; endpoints: number; probe: number };
  failCatalogue?: Error;
  failEndpoints?: Error;
  probe: () => Promise<{ ok: true } | { ok: false; reason: string }>;
}

function fake(): Fake {
  const f: Fake = {
    catalogue: new Set(["a/b"]),
    counts: { "a/b": 2 },
    calls: { catalogue: 0, endpoints: 0, probe: 0 },
    probe: async () => ({ ok: true }),
    async fetchCatalogue() {
      f.calls.catalogue++;
      await Promise.resolve();
      if (f.failCatalogue) throw f.failCatalogue;
      return f.catalogue;
    },
    async fetchProviderCount(id) {
      f.calls.endpoints++;
      await Promise.resolve();
      if (f.failEndpoints) throw f.failEndpoints;
      return f.counts[id] ?? 0;
    },
    async runProbe() {
      f.calls.probe++;
      await Promise.resolve();
      return f.probe();
    },
  };
  return f;
}

function setup(f: Fake, backoff = 30_000) {
  return createChecker({
    openrouter: f,
    intervalMs: INTERVAL,
    catalogueCacheMs: INTERVAL,
    now: () => clock,
    failureBackoffMs: backoff,
  });
}

beforeEach(() => {
  clock = Date.parse("2026-12-19T12:00:00.000Z");
  openDbs(":memory:");
});
afterEach(() => closeDbs());

test("first request creates row and records UP", async () => {
  const f = fake();
  const r = await setup(f).resolve("a", "b");
  assert.equal(r.kind, "ok");
  if (r.kind !== "ok") return;
  const v = deriveView(r.row, clock, INTERVAL);
  assert.equal(v.status, "UP");
  assert.equal(v.providers, 2);
  assert.equal(v.inference, "UNKNOWN");
});

test("fresh catalogue makes no upstream call; stale refetches", async () => {
  const f = fake();
  const c = setup(f);
  await c.resolve("a", "b");
  await c.resolve("a", "b");
  assert.deepEqual(f.calls, { catalogue: 1, endpoints: 1, probe: 0 });
  clock += INTERVAL + 1;
  await c.resolve("a", "b");
  assert.equal(f.calls.endpoints, 2);
});

test("zero providers is DOWN", async () => {
  const f = fake();
  f.counts["a/b"] = 0;
  const r = await setup(f).resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind === "ok")
    assert.equal(deriveView(r.row, clock, INTERVAL).status, "DOWN");
});

test("never-seen absent model: not_found, nothing persisted, no endpoint call", async () => {
  const f = fake();
  const r = await setup(f).resolve("x", "y");
  assert.equal(r.kind, "not_found");
  assert.equal(dbListModels().length, 0);
  assert.equal(f.calls.endpoints, 0);
});

test("delisted model with a row: DOWN, 0 providers, never probed", async () => {
  const f = fake();
  const c = setup(f);
  await c.resolve("a", "b");
  f.catalogue = new Set();
  clock += INTERVAL + 1;
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind !== "ok") return;
  const v = deriveView(r.row, clock, INTERVAL);
  assert.equal(v.status, "DOWN");
  assert.equal(v.providers, 0);
  await c.refreshInferenceIfStale(r.row);
  assert.equal(f.calls.probe, 0);
});

test("catalogue outage: unknown for new model, stored row kept for known", async () => {
  const f = fake();
  const c = setup(f);
  f.failCatalogue = new UpstreamError("http_500");
  assert.equal((await c.resolve("a", "b")).kind, "unknown");
  assert.equal(dbListModels().length, 0);

  f.failCatalogue = undefined;
  clock += 60_000; // past backoff
  await c.resolve("a", "b");
  const before = dbGetModel("a", "b")!;
  clock += INTERVAL + 1;
  f.failCatalogue = new UpstreamError("http_500");
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  const after = dbGetModel("a", "b")!;
  assert.equal(after.catalogue_checked_at, before.catalogue_checked_at);
  assert.equal(after.catalogue_status, "UP");
  if (r.kind === "ok")
    assert.equal(deriveView(r.row, clock, INTERVAL).status, "UNKNOWN");
});

test("failed endpoint refresh leaves status and timestamp untouched, records error", async () => {
  const f = fake();
  const c = setup(f);
  await c.resolve("a", "b");
  const before = dbGetModel("a", "b")!;
  clock += INTERVAL + 1;
  f.failEndpoints = new UpstreamError("timeout");
  await c.resolve("a", "b");
  const after = dbGetModel("a", "b")!;
  assert.equal(after.catalogue_checked_at, before.catalogue_checked_at);
  assert.equal(after.catalogue_status, "UP");
  assert.equal(after.provider_count, 2);
  assert.equal(after.last_catalogue_error, "timeout");
});

test("failure backoff: outage is not hammered", async () => {
  const f = fake();
  const c = setup(f);
  f.failCatalogue = new UpstreamError("http_503");
  await c.resolve("a", "b");
  await c.resolve("a", "b");
  await c.resolve("a", "b");
  assert.equal(f.calls.catalogue, 1);
  clock += 31_000;
  await c.resolve("a", "b");
  assert.equal(f.calls.catalogue, 2);
});

test("concurrent requests produce one upstream request each", async () => {
  const f = fake();
  const c = setup(f);
  const rs = await Promise.all(
    Array.from({ length: 10 }, () => c.resolve("a", "b")),
  );
  assert.ok(rs.every((r) => r.kind === "ok"));
  assert.equal(f.calls.catalogue, 1);
  assert.equal(f.calls.endpoints, 1);

  const r = rs[0];
  if (r.kind !== "ok") return;
  await Promise.all(
    Array.from({ length: 10 }, () => c.refreshInferenceIfStale(r.row)),
  );
  assert.equal(f.calls.probe, 1);
});

test("probe: only when stale; success UP; failure DOWN and advances timestamp", async () => {
  const f = fake();
  const c = setup(f);
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind !== "ok") return;

  let row = await c.refreshInferenceIfStale(r.row);
  assert.equal(row.inference_status, "UP");
  await c.refreshInferenceIfStale(row);
  assert.equal(f.calls.probe, 1);

  clock += INTERVAL + 1;
  const r2 = await c.resolve("a", "b");
  assert.ok(r2.kind === "ok");
  if (r2.kind !== "ok") return;
  const stamp = dbGetModel("a", "b")!.inference_checked_at;
  f.probe = async () => ({ ok: false, reason: "http_500" });
  row = await c.refreshInferenceIfStale(r2.row);
  assert.equal(f.calls.probe, 2);
  assert.equal(row.inference_status, "DOWN");
  assert.equal(row.last_inference_error, "http_500");
  assert.notEqual(row.inference_checked_at, stamp);
  const v = deriveView(row, clock, INTERVAL);
  assert.equal(v.inference, "DOWN");
  assert.equal(v.status, "DOWN");
});

test("OurSideError propagates and records nothing", async () => {
  const f = fake();
  const c = setup(f);
  f.failCatalogue = new OurSideError("openrouter_http_401");
  await assert.rejects(c.resolve("a", "b"), OurSideError);
  assert.equal(dbListModels().length, 0);

  f.failCatalogue = undefined;
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind !== "ok") return;
  f.probe = async () => {
    throw new OurSideError("openrouter_http_402");
  };
  await assert.rejects(c.refreshInferenceIfStale(r.row), OurSideError);
  assert.equal(dbGetModel("a", "b")!.inference_checked_at, null);
  // in-flight entry cleaned up: a later call can run again
  f.probe = async () => ({ ok: true });
  const row = await c.refreshInferenceIfStale(r.row);
  assert.equal(row.inference_status, "UP");
});

test("probe also refreshes a still-fresh catalogue result, so both expire together", async () => {
  const f = fake();
  const c = setup(f);
  await c.resolve("a", "b"); // catalogue checked at t0
  clock += INTERVAL - 1000; // catalogue nearly stale
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind !== "ok") return;
  const endpointsBefore = f.calls.endpoints;
  const row = await c.refreshInferenceIfStale(r.row);
  assert.equal(f.calls.endpoints, endpointsBefore + 1);
  assert.equal(row.catalogue_checked_at, row.inference_checked_at);
  clock += 2000; // past the original catalogue expiry
  assert.equal(deriveView(row, clock, INTERVAL).status, "UP");
});

test("probe and catalogue refresh run together; zero providers gives DOWN", async () => {
  const f = fake();
  const c = setup(f);
  await c.resolve("a", "b");
  clock += INTERVAL - 1000;
  const r = await c.resolve("a", "b");
  assert.ok(r.kind === "ok");
  if (r.kind !== "ok") return;
  f.counts["a/b"] = 0;
  f.probe = async () => ({ ok: false, reason: "http_404" });
  const row = await c.refreshInferenceIfStale(r.row);
  assert.equal(f.calls.probe, 1);
  assert.equal(row.catalogue_status, "DOWN");
  assert.equal(row.inference_status, "DOWN");
});
