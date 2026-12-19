import { STUB_PORT } from "./env.ts";

const base = `http://127.0.0.1:${STUB_PORT}/__control`;

export interface StubState {
  catalogue: string[];
  counts: Record<string, number>;
  inference: Record<string, "ok" | "fail" | "slow" | "empty">;
  authFail: number | null;
  catalogueFail: number | null;
  endpointsFail: number | null;
}
export interface Counts {
  catalogue: number;
  endpoints: number;
  probe: number;
}

async function post(path: string, body?: unknown) {
  const r = await fetch(`${base}${path}`, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error(`stub ${path} → ${r.status}`);
}

export const stub = {
  // Merges maps/lists key-by-key; replaces scalars.
  set: (patch: Partial<StubState>) => post("/state", patch),
  reset: () => post("/reset"),
  resetCounts: () => post("/reset-counts"),
  counts: async (): Promise<Counts> =>
    (await fetch(`${base}/counts`)).json() as Promise<Counts>,
};
