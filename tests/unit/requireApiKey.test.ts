import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBearer } from "../../src/middleware/requireApiKey.ts";

const KEY = "k".repeat(40);

test("accepts the right token", () =>
  assert.equal(checkBearer(`Bearer ${KEY}`, KEY), true));
test("rejects missing header", () =>
  assert.equal(checkBearer(undefined, KEY), false));
test("rejects wrong scheme", () => {
  assert.equal(checkBearer(`Basic ${KEY}`, KEY), false);
  assert.equal(checkBearer(KEY, KEY), false);
});
test("rejects wrong token, including different lengths", () => {
  assert.equal(checkBearer(`Bearer ${"x".repeat(40)}`, KEY), false);
  assert.equal(checkBearer("Bearer x", KEY), false);
  assert.equal(checkBearer(`Bearer ${KEY}extra`, KEY), false);
  assert.equal(checkBearer("Bearer ", KEY), false);
});
