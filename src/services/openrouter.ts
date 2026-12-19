import { PROBE_MAX_TOKENS, PROBE_PROMPT } from "../constants.ts";

// Our side of the fence: bad key / no credit. Surfaces as HTTP 500, nothing recorded.
export class OurSideError extends Error {}
// OpenRouter outage / rate limit / garbage: indeterminate, status becomes UNKNOWN.
export class UpstreamError extends Error {}

export type ProbeResult = { ok: true } | { ok: false; reason: string };

export interface OpenRouterOptions {
  baseUrl: string;
  apiKey: string;
  catalogueTimeoutMs: number;
  inferenceTimeoutMs: number;
  fetch?: typeof fetch;
}

export interface OpenRouterClient {
  fetchCatalogue(): Promise<Set<string>>;
  fetchProviderCount(id: string): Promise<number>;
  runProbe(id: string): Promise<ProbeResult>;
}

function isTimeout(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

// Error messages here are safe to store/log: short classifications only, never upstream bodies.
export function createOpenRouter(opts: OpenRouterOptions): OpenRouterClient {
  const doFetch = opts.fetch ?? fetch;
  // Only the inference probe needs the key; the catalogue endpoints are public.
  const probeHeaders = { Authorization: `Bearer ${opts.apiKey}` };

  async function getJson(
    url: string,
  ): Promise<{ status: number; body: unknown }> {
    let res: Response;
    try {
      res = await doFetch(url, {
        signal: AbortSignal.timeout(opts.catalogueTimeoutMs),
      });
    } catch (err) {
      throw new UpstreamError(isTimeout(err) ? "timeout" : "network");
    }
    if (!res.ok) return { status: res.status, body: null };
    try {
      return { status: res.status, body: await res.json() };
    } catch {
      throw new UpstreamError("malformed_json");
    }
  }

  return {
    async fetchCatalogue() {
      const { status, body } = await getJson(`${opts.baseUrl}/models`);
      if (status !== 200) throw new UpstreamError(`http_${status}`);
      const data = (body as { data?: unknown } | null)?.data;
      if (!Array.isArray(data)) throw new UpstreamError("malformed_catalogue");
      const ids = new Set<string>();
      for (const m of data) {
        const id = (m as { id?: unknown } | null)?.id;
        if (typeof id === "string") ids.add(id);
      }
      return ids;
    },

    async fetchProviderCount(id) {
      const url = `${opts.baseUrl}/models/${id.split("/").map(encodeURIComponent).join("/")}/endpoints`;
      const { status, body } = await getJson(url);
      if (status === 404) return 0;
      if (status !== 200) throw new UpstreamError(`http_${status}`);
      const endpoints = (body as { data?: { endpoints?: unknown } } | null)
        ?.data?.endpoints;
      if (!Array.isArray(endpoints))
        throw new UpstreamError("malformed_endpoints");
      return endpoints.length;
    },

    async runProbe(id) {
      let res: Response;
      try {
        res = await doFetch(`${opts.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { ...probeHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: id,
            messages: [{ role: "user", content: PROBE_PROMPT }],
            max_tokens: PROBE_MAX_TOKENS,
          }),
          signal: AbortSignal.timeout(opts.inferenceTimeoutMs),
        });
      } catch (err) {
        return { ok: false, reason: isTimeout(err) ? "timeout" : "network" };
      }
      if (res.status === 401 || res.status === 402) {
        throw new OurSideError(`openrouter_http_${res.status}`);
      }
      if (!res.ok) return { ok: false, reason: `http_${res.status}` };
      try {
        const body = (await res.json()) as {
          error?: unknown;
          choices?: unknown;
        };
        if (
          body.error ||
          !Array.isArray(body.choices) ||
          body.choices.length === 0
        ) {
          return { ok: false, reason: "empty_response" };
        }
        return { ok: true };
      } catch {
        return { ok: false, reason: "empty_response" };
      }
    },
  };
}
