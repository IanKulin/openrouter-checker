import { spawn, type ChildProcess } from "node:child_process";
import { sleep } from "./env.ts";

export async function waitHealthy(
  port: number,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error(`Server on port ${port} did not become healthy`);
}

export function spawnNode(
  script: string,
  env: Record<string, string>,
): ChildProcess {
  return spawn("node", [script], {
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
}

export function stopProc(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (proc.exitCode !== null) return resolve();
    proc.once("exit", () => resolve());
    proc.kill("SIGTERM");
  });
}
