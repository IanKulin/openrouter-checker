// Side-effect-free: safe to import from anywhere (tests, scripts) without env.

export const PROBE_PROMPT = "Hi";
// Some providers reject very small values; 16 is the common floor.
export const PROBE_MAX_TOKENS = 16;

export const MODEL_ID_PART = /^[A-Za-z0-9._:~+-]+$/;
export const MODEL_ID_PART_MAX = 100;
// "company/model": two parts and the separating slash.
export const MODEL_ID_MAX = MODEL_ID_PART_MAX * 2 + 1;
export const RESERVED_COMPANY = "private";

// After a failed upstream call, don't retry for this long (in-memory only).
export const FAILURE_BACKOFF_MS = 30_000;
