import { resolveTrustProxy } from "./trustProxy.ts";

const MIN_SECRET_LEN = 32;

export function checkSecret(
  name: string,
  raw: string | undefined,
  errors: string[],
): string {
  if (!raw || raw.length < MIN_SECRET_LEN) {
    errors.push(
      `${name} must be set and at least ${MIN_SECRET_LEN} characters`,
    );
    return "";
  }
  return raw;
}

function checkNonEmpty(
  name: string,
  raw: string | undefined,
  errors: string[],
): string {
  if (!raw || raw.trim() === "") {
    errors.push(`${name} must be set`);
    return "";
  }
  return raw.trim();
}

function posInt(
  name: string,
  raw: string | undefined,
  def: number,
  errors: string[],
): number {
  if (raw === undefined || raw.trim() === "") return def;
  if (!/^\d+$/.test(raw.trim()) || Number(raw) <= 0) {
    errors.push(`${name} must be a positive integer`);
    return def;
  }
  return Number(raw);
}

export interface Config {
  port: number;
  dbDir: string;
  openrouterApiKey: string;
  appApiKey: string;
  checkIntervalMs: number;
  inferenceTimeoutMs: number;
  catalogueTimeoutMs: number;
  catalogueCacheMs: number;
  failureBackoffMs: number;
  openrouterBaseUrl: string;
  privateRateLimitPerMin: number;
  publicRateLimitPerMin: number;
  trustProxy: number | boolean | string;
}

// Pure (takes env, not the global) so it unit-tests without booting the app.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const errors: string[] = [];
  const checkSeconds = posInt(
    "CHECK_INTERVAL_SECONDS",
    env.CHECK_INTERVAL_SECONDS,
    300,
    errors,
  );
  let trustProxy: number | boolean | string = 0;
  try {
    trustProxy = resolveTrustProxy(env.TRUST_PROXY);
  } catch (err) {
    errors.push((err as Error).message);
  }
  const cfg: Config = {
    port: posInt("PORT", env.PORT, 3000, errors),
    dbDir: env.DB_DIR?.trim() || "data",
    openrouterApiKey: checkNonEmpty(
      "OPENROUTER_API_KEY",
      env.OPENROUTER_API_KEY,
      errors,
    ),
    appApiKey: checkSecret("APP_API_KEY", env.APP_API_KEY, errors),
    checkIntervalMs: checkSeconds * 1000,
    inferenceTimeoutMs: posInt(
      "INFERENCE_TIMEOUT_MS",
      env.INFERENCE_TIMEOUT_MS,
      20_000,
      errors,
    ),
    catalogueTimeoutMs: posInt(
      "CATALOGUE_TIMEOUT_MS",
      env.CATALOGUE_TIMEOUT_MS,
      10_000,
      errors,
    ),
    catalogueCacheMs:
      posInt(
        "CATALOGUE_CACHE_SECONDS",
        env.CATALOGUE_CACHE_SECONDS,
        checkSeconds,
        errors,
      ) * 1000,
    failureBackoffMs:
      posInt(
        "FAILURE_BACKOFF_SECONDS",
        env.FAILURE_BACKOFF_SECONDS,
        30,
        errors,
      ) * 1000,
    openrouterBaseUrl: (
      env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1"
    ).replace(/\/+$/, ""),
    privateRateLimitPerMin: posInt(
      "PRIVATE_RATE_LIMIT_PER_MIN",
      env.PRIVATE_RATE_LIMIT_PER_MIN,
      30,
      errors,
    ),
    publicRateLimitPerMin: posInt(
      "PUBLIC_RATE_LIMIT_PER_MIN",
      env.PUBLIC_RATE_LIMIT_PER_MIN,
      120,
      errors,
    ),
    trustProxy,
  };
  if (errors.length > 0)
    throw new Error(`Invalid configuration:\n  - ${errors.join("\n  - ")}`);
  return cfg;
}
