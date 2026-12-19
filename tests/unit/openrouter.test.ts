import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createOpenRouter,
  OurSideError,
  UpstreamError,
} from "../../src/services/openrouter.ts";

type Handler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response>;

function client(h: Handler) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    return h(String(url), init);
  }) as typeof fetch;
  return {
    calls,
    or: createOpenRouter({
      baseUrl: "http://x/api/v1",
      apiKey: "sk-test",
      catalogueTimeoutMs: 1000,
      inferenceTimeoutMs: 1000,
      fetch: f,
    }),
  };
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status });

test("catalogue returns id set", async () => {
  const { or } = client(() =>
    json({ data: [{ id: "a/b" }, { id: "c/d:free" }, {}] }),
  );
  assert.deepEqual([...(await or.fetchCatalogue())], ["a/b", "c/d:free"]);
});

test("catalogue failures are UpstreamError", async () => {
  for (const h of [
    () => json({}, 500),
    () => json({}, 429),
    () => json({ nope: 1 }),
    () => new Response("not json"),
    () => {
      throw new TypeError("network");
    },
    () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    },
  ] as Handler[]) {
    await assert.rejects(client(h).or.fetchCatalogue(), UpstreamError);
  }
});

test("probe 401/402 are OurSideError", async () => {
  for (const s of [401, 402]) {
    const { or } = client(() => json({ error: "secret upstream text" }, s));
    await assert.rejects(or.runProbe("a/b"), OurSideError);
  }
});

test("catalogue calls send no Authorization header; probe does", async () => {
  const seen: Array<[string, unknown]> = [];
  const { or } = client((url, init) => {
    seen.push([
      url,
      (init?.headers as Record<string, string> | undefined)?.Authorization,
    ]);
    if (url.endsWith("/models")) return json({ data: [] });
    if (url.endsWith("/endpoints")) return json({ data: { endpoints: [] } });
    return json({ choices: [{}] });
  });
  await or.fetchCatalogue();
  await or.fetchProviderCount("a/b");
  await or.runProbe("a/b");
  assert.equal(seen[0][1], undefined);
  assert.equal(seen[1][1], undefined);
  assert.equal(seen[2][1], "Bearer sk-test");
});

test("provider count: present, zero, absent(404), failure", async () => {
  assert.equal(
    await client(() =>
      json({ data: { endpoints: [{}, {}, {}] } }),
    ).or.fetchProviderCount("a/b"),
    3,
  );
  assert.equal(
    await client(() => json({ data: { endpoints: [] } })).or.fetchProviderCount(
      "a/b",
    ),
    0,
  );
  assert.equal(
    await client(() => json({}, 404)).or.fetchProviderCount("a/b"),
    0,
  );
  await assert.rejects(
    client(() => json({}, 503)).or.fetchProviderCount("a/b"),
    UpstreamError,
  );
  await assert.rejects(
    client(() => json({ data: {} })).or.fetchProviderCount("a/b"),
    UpstreamError,
  );
});

test("provider count URL encodes each segment", async () => {
  const { or, calls } = client(() => json({ data: { endpoints: [] } }));
  await or.fetchProviderCount("a/b:free");
  assert.equal(calls[0], "http://x/api/v1/models/a/b%3Afree/endpoints");
});

test("probe success sends minimal request with bearer key", async () => {
  let seen: RequestInit | undefined;
  const { or } = client((_u, init) => {
    seen = init;
    return json({ choices: [{ message: { content: "" } }] });
  });
  assert.deepEqual(await or.runProbe("a/b"), { ok: true });
  const body = JSON.parse(String(seen?.body));
  assert.equal(body.model, "a/b");
  assert.ok(body.max_tokens <= 16);
  assert.equal(
    (seen?.headers as Record<string, string>).Authorization,
    "Bearer sk-test",
  );
});

test("probe failure classification (model side)", async () => {
  const cases: Array<[Handler, string]> = [
    [() => json({}, 500), "http_500"],
    [() => json({}, 429), "http_429"],
    [() => json({}, 400), "http_400"],
    [() => json({ choices: [] }), "empty_response"],
    [() => json({ error: { message: "x" } }), "empty_response"],
    [() => new Response("<html>"), "empty_response"],
    [
      () => {
        throw new TypeError("boom");
      },
      "network",
    ],
    [
      () => {
        throw Object.assign(new Error("t"), { name: "TimeoutError" });
      },
      "timeout",
    ],
  ];
  for (const [h, reason] of cases) {
    assert.deepEqual(await client(h).or.runProbe("a/b"), { ok: false, reason });
  }
});
