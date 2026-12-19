import { existsSync, readFileSync, rmSync } from "node:fs";
import { PID_FILE } from "./helpers/env.ts";

export default async function globalTeardown() {
  if (!existsSync(PID_FILE)) return;
  const pids = JSON.parse(readFileSync(PID_FILE, "utf8")) as Record<
    string,
    number
  >;
  for (const pid of Object.values(pids)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  rmSync(PID_FILE, { force: true });
}
