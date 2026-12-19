import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnNode } from "./helpers/app.ts";
import { waitHealthy } from "./helpers/app.ts";
import { appEnv, OR_KEY, PID_FILE, STUB_PORT, sleep } from "./helpers/env.ts";

async function waitStub() {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`http://127.0.0.1:${STUB_PORT}/__control/counts`);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error("stub did not start");
}

export default async function globalSetup() {
  rmSync("data/test", { recursive: true, force: true });
  rmSync("data/test-restart", { recursive: true, force: true });
  mkdirSync("data", { recursive: true });

  // The stub must be up before the app so nothing sees it as down.
  const stub = spawnNode("tests/e2e/stub-server.ts", {
    PATH: process.env.PATH ?? "",
    STUB_PORT: String(STUB_PORT),
    STUB_KEY: OR_KEY,
  });
  await waitStub();

  const app = spawnNode("src/server.ts", appEnv());
  await waitHealthy(Number(appEnv().PORT));

  writeFileSync(PID_FILE, JSON.stringify({ stub: stub.pid, app: app.pid }));
}
