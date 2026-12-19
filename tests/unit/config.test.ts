import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../src/loadConfig.ts";

const good = {
  OPENROUTER_API_KEY: "sk-or-x",
  APP_API_KEY: "a".repeat(32),
  TRUST_PROXY: "1",
};

test("defaults applied", () => {
  const c = loadConfig(good);
  assert.equal(c.port, 3000);
  assert.equal(c.dbDir, "data");
  assert.equal(c.checkIntervalMs, 300_000);
  assert.equal(c.catalogueCacheMs, 300_000);
  assert.equal(c.trustProxy, 1);
  assert.equal(c.openrouterBaseUrl, "https://openrouter.ai/api/v1");
});

test("cache defaults to check interval", () => {
  assert.equal(
    loadConfig({ ...good, CHECK_INTERVAL_SECONDS: "60" }).catalogueCacheMs,
    60_000,
  );
});

test("all problems reported in one error", () => {
  assert.throws(
    () => loadConfig({ APP_API_KEY: "short", CHECK_INTERVAL_SECONDS: "-1" }),
    (e: Error) =>
      /OPENROUTER_API_KEY/.test(e.message) &&
      /APP_API_KEY/.test(e.message) &&
      /TRUST_PROXY/.test(e.message) &&
      /CHECK_INTERVAL_SECONDS/.test(e.message),
  );
});

test("short APP_API_KEY rejected", () => {
  assert.throws(
    () => loadConfig({ ...good, APP_API_KEY: "a".repeat(31) }),
    /APP_API_KEY/,
  );
});

test("missing TRUST_PROXY rejected", () => {
  assert.throws(
    () => loadConfig({ ...good, TRUST_PROXY: undefined }),
    /TRUST_PROXY/,
  );
});

test("secrets are not in the error message", () => {
  try {
    loadConfig({
      ...good,
      OPENROUTER_API_KEY: "sk-or-secret",
      APP_API_KEY: "tooshort-secret",
    });
    assert.fail("should throw");
  } catch (e) {
    assert.doesNotMatch((e as Error).message, /tooshort-secret|sk-or-secret/);
  }
});
