import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveView,
  isFresh,
  type ModelRow,
  type Status,
} from "../../src/services/status.ts";

const INTERVAL = 300_000;
const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const FRESH = new Date(NOW - 60_000).toISOString();
const STALE = new Date(NOW - 600_000).toISOString();

function row(over: Partial<ModelRow>): ModelRow {
  return {
    company: "a",
    model: "b",
    catalogue_status: "UNKNOWN",
    provider_count: 0,
    catalogue_checked_at: null,
    inference_status: "UNKNOWN",
    inference_checked_at: null,
    last_catalogue_error: null,
    last_inference_error: null,
    created_at: STALE,
    updated_at: STALE,
    ...over,
  };
}

test("isFresh boundaries", () => {
  assert.equal(isFresh(null, NOW, INTERVAL), false);
  assert.equal(
    isFresh(new Date(NOW - INTERVAL + 1).toISOString(), NOW, INTERVAL),
    true,
  );
  assert.equal(
    isFresh(new Date(NOW - INTERVAL).toISOString(), NOW, INTERVAL),
    false,
  );
  assert.equal(isFresh("garbage", NOW, INTERVAL), false);
});

test("matrix: catalogue x inference x freshness", () => {
  const cats: Array<[Status, string | null]> = [
    ["UP", FRESH],
    ["DOWN", FRESH],
    ["UP", STALE],
    ["UP", null],
    ["UNKNOWN", FRESH],
  ];
  const infs: Array<[Status, string | null]> = [
    ["UP", FRESH],
    ["DOWN", FRESH],
    ["UP", STALE],
    ["DOWN", STALE],
    ["UNKNOWN", null],
  ];
  for (const [cs, ct] of cats) {
    for (const [is, it] of infs) {
      const v = deriveView(
        row({
          catalogue_status: cs,
          catalogue_checked_at: ct,
          inference_status: is,
          inference_checked_at: it,
        }),
        NOW,
        INTERVAL,
      );
      const infFresh = it === FRESH;
      const catEff: Status = ct === FRESH ? cs : "UNKNOWN";
      const infEff: Status = infFresh ? is : "UNKNOWN";
      assert.equal(v.inference, infEff);
      assert.equal(
        v.status,
        infEff === "DOWN" ? "DOWN" : catEff,
        `${cs}/${ct} ${is}/${it}`,
      );
      // timestamps reported as stored, even when stale
      assert.equal(v.status_checked_at, ct);
      assert.equal(v.inference_checked_at, it);
    }
  }
});

test("fresh inference UP does not upgrade catalogue DOWN or UNKNOWN", () => {
  const down = deriveView(
    row({
      catalogue_status: "DOWN",
      catalogue_checked_at: FRESH,
      inference_status: "UP",
      inference_checked_at: FRESH,
    }),
    NOW,
    INTERVAL,
  );
  assert.equal(down.status, "DOWN");
  const unk = deriveView(
    row({
      catalogue_status: "UP",
      catalogue_checked_at: STALE,
      inference_status: "UP",
      inference_checked_at: FRESH,
    }),
    NOW,
    INTERVAL,
  );
  assert.equal(unk.status, "UNKNOWN");
});

test("exact API shape", () => {
  const v = deriveView(row({ provider_count: 4 }), NOW, INTERVAL);
  assert.deepEqual(Object.keys(v).sort(), [
    "company",
    "inference",
    "inference_checked_at",
    "model",
    "providers",
    "status",
    "status_checked_at",
  ]);
  assert.equal(v.providers, 4);
});
