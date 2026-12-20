import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseModelId,
  parseModelIdString,
} from "../../src/services/modelId.ts";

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

test("parseModelIdString", () => {
  const ok = parseModelIdString("  a/b  ");
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual([ok.company, ok.model, ok.id], ["a", "b", "a/b"]);
  for (const bad of [
    "ab",
    "",
    "/",
    "/b",
    "a/",
    "a/b/c",
    "private/x",
    "a/..",
    `${"x".repeat(101)}/y`,
    `y/${"x".repeat(101)}`,
    undefined,
    ["a/b", "c/d"],
    42,
  ])
    assert.equal(parseModelIdString(bad).ok, false, String(bad));
  assert.ok(parseModelIdString(`${"x".repeat(100)}/${"y".repeat(100)}`).ok);
});
