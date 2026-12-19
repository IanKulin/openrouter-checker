// PURE: no I/O, no clock — `now` and `intervalMs` are always passed in.

export type Status = "UP" | "DOWN" | "UNKNOWN";

export interface ModelRow {
  company: string;
  model: string;
  catalogue_status: Status;
  provider_count: number;
  catalogue_checked_at: string | null;
  inference_status: Status;
  inference_checked_at: string | null;
  last_catalogue_error: string | null;
  last_inference_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface StatusView {
  company: string;
  model: string;
  status: Status;
  inference: Status;
  status_checked_at: string | null;
  inference_checked_at: string | null;
  providers: number;
}

export function isFresh(
  ts: string | null,
  nowMs: number,
  intervalMs: number,
): boolean {
  if (ts === null) return false;
  const t = Date.parse(ts);
  return Number.isFinite(t) && nowMs - t < intervalMs;
}

export function deriveView(
  row: ModelRow,
  nowMs: number,
  intervalMs: number,
): StatusView {
  const inference: Status = isFresh(row.inference_checked_at, nowMs, intervalMs)
    ? row.inference_status
    : "UNKNOWN";
  const catalogue: Status = isFresh(row.catalogue_checked_at, nowMs, intervalMs)
    ? row.catalogue_status
    : "UNKNOWN";
  return {
    company: row.company,
    model: row.model,
    status: inference === "DOWN" ? "DOWN" : catalogue,
    inference,
    status_checked_at: row.catalogue_checked_at,
    inference_checked_at: row.inference_checked_at,
    providers: row.provider_count,
  };
}

// A view for a model we know nothing about and could not look up.
export function unknownView(company: string, model: string): StatusView {
  return {
    company,
    model,
    status: "UNKNOWN",
    inference: "UNKNOWN",
    status_checked_at: null,
    inference_checked_at: null,
    providers: 0,
  };
}
