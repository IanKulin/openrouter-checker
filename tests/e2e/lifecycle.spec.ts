import { test, expect } from "@playwright/test";
import { spawnNode, stopProc, waitHealthy } from "./helpers/app.ts";
import { APP_KEY, appEnv, sleep } from "./helpers/env.ts";
import { stub } from "./helpers/stub-client.ts";

const PORT = 4012;
const env = (over: Record<string, string> = {}) =>
  appEnv({ PORT: String(PORT), DB_DIR: "data/test-restart", ...over });
const url = (p: string) => `http://127.0.0.1:${PORT}${p}`;

test("12: results persist across a restart", async () => {
  await stub.reset();
  await sleep(1200);
  await stub.set({ catalogue: ["e2e/persist"], counts: { "e2e/persist": 5 } });

  let proc = spawnNode("src/server.ts", env());
  await waitHealthy(PORT);
  const before = await (
    await fetch(url("/v1/private/e2e/persist"), {
      headers: { Authorization: `Bearer ${APP_KEY}` },
    })
  ).json();
  expect(before).toMatchObject({ status: "UP", inference: "UP", providers: 5 });
  await stopProc(proc);

  await stub.resetCounts();
  proc = spawnNode("src/server.ts", env());
  try {
    await waitHealthy(PORT);
    const after = await (await fetch(url("/v1/e2e/persist"))).json();
    expect(after).toEqual(before);
    expect(await stub.counts()).toEqual({
      catalogue: 0,
      endpoints: 0,
      probe: 0,
    });
  } finally {
    await stopProc(proc);
  }
});

test("private endpoint is rate limited", async () => {
  const proc = spawnNode(
    "src/server.ts",
    env({ PRIVATE_RATE_LIMIT_PER_MIN: "2", DB_DIR: "data/test-restart" }),
  );
  try {
    await waitHealthy(PORT);
    const codes: number[] = [];
    for (let i = 0; i < 3; i++)
      codes.push((await fetch(url("/v1/private/e2e/x"))).status);
    expect(codes).toEqual([401, 401, 429]);
  } finally {
    await stopProc(proc);
  }
});

test("check form is rate limited", async () => {
  const proc = spawnNode(
    "src/server.ts",
    env({ PUBLIC_RATE_LIMIT_PER_MIN: "2", DB_DIR: "data/test-restart" }),
  );
  try {
    await waitHealthy(PORT);
    const codes: number[] = [];
    for (let i = 0; i < 3; i++)
      codes.push(
        (
          await fetch(url("/models/check"), {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "model=bad",
          })
        ).status,
      );
    expect(codes).toEqual([400, 400, 429]);
  } finally {
    await stopProc(proc);
  }
});

test("app refuses to boot with bad config", async () => {
  const proc = spawnNode(
    "src/server.ts",
    env({ APP_API_KEY: "short", TRUST_PROXY: "" }),
  );
  const code = await new Promise<number | null>((r) => proc.once("exit", r));
  expect(code).toBe(1);
});
