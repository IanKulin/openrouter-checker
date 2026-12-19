export const STUB_PORT = 4010;
export const APP_PORT = 4011;
export const APP_KEY = "e2e-app-api-key-0123456789abcdef0123456789";
export const OR_KEY = "sk-or-e2e-stub-key-do-not-leak";
export const INTERVAL_S = 3;
export const CACHE_S = 1;
export const INTERVAL_MS = INTERVAL_S * 1000;
export const CACHE_MS = CACHE_S * 1000;
export const PID_FILE = "data/e2e-pids.json";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function appEnv(
  over: Record<string, string> = {},
): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    PORT: String(APP_PORT),
    DB_DIR: "data/test",
    OPENROUTER_API_KEY: OR_KEY,
    APP_API_KEY: APP_KEY,
    OPENROUTER_BASE_URL: `http://127.0.0.1:${STUB_PORT}/api/v1`,
    CHECK_INTERVAL_SECONDS: String(INTERVAL_S),
    CATALOGUE_CACHE_SECONDS: String(CACHE_S),
    FAILURE_BACKOFF_SECONDS: "1",
    INFERENCE_TIMEOUT_MS: "1000",
    CATALOGUE_TIMEOUT_MS: "2000",
    PRIVATE_RATE_LIMIT_PER_MIN: "100000",
    PUBLIC_RATE_LIMIT_PER_MIN: "100000",
    TRUST_PROXY: "0",
    ...over,
  };
}
