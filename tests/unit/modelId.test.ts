import { test } from "node:test";
import assert from "node:assert/strict";
import { parseModelId } from "../../src/services/modelId.ts";

test("valid ids", () => {
  for (const [c, m] of [
    ["anthropic", "claude-sonnet-4"],
    ["meta-llama", "llama-3.3-70b-instruct:free"],
    ["openai", "gpt-4.1"],
    ["~google", "gemini-helium-latest"],
  ]) {
    const r = parseModelId(c, m);
    assert.ok(r.ok, `${c}/${m}`);
    if (r.ok) assert.equal(r.id, `${c}/${m}`);
  }
});

test("rejects bad input", () => {
  for (const [c, m] of [
    ["", "x"],
    ["x", ""],
    ["..", "x"],
    ["a", "b..c"],
    ["a b", "c"],
    ["a", "b/c"],
    ["a", "b'; DROP TABLE models;--"],
    ["x".repeat(101), "y"],
    ["private", "x"],
    ["PRIVATE", "x"],
  ]) {
    assert.equal(parseModelId(c, m).ok, false, `${c}/${m}`);
  }
  assert.equal(parseModelId(undefined, "x").ok, false);
});
