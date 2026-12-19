import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTrustProxy, resolveTrustProxy } from "../../src/trustProxy.ts";

test("numeric becomes a number", () =>
  assert.strictEqual(parseTrustProxy("1"), 1));
test("true/false booleans", () => {
  assert.strictEqual(parseTrustProxy("true"), true);
  assert.strictEqual(parseTrustProxy("FALSE"), false);
});
test("csv and subnet pass through", () => {
  assert.equal(parseTrustProxy("loopback, 10.0.0.0/8"), "loopback, 10.0.0.0/8");
});
test("0 is valid", () => assert.strictEqual(resolveTrustProxy("0"), 0));
test("empty/undefined throws", () => {
  assert.throws(() => resolveTrustProxy(undefined));
  assert.throws(() => resolveTrustProxy("  "));
});
