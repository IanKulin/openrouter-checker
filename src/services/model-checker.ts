import { FAILURE_BACKOFF_MS } from "../constants.ts";
import {
  dbGetModel,
  dbInsertModel,
  dbRecordCatalogueError,
  dbSaveCatalogueResult,
  dbSaveInferenceResult,
} from "../db.ts";
import logger from "../logger.ts";
import { UpstreamError, type OpenRouterClient } from "./openrouter.ts";
import { isFresh, type ModelRow } from "./status.ts";

export type Resolution =
  | { kind: "not_found" } // never seen and not in the catalogue
  | { kind: "unknown" } // never seen and the catalogue is unreachable
  | { kind: "ok"; row: ModelRow };

export interface CheckerOptions {
  openrouter: OpenRouterClient;
  intervalMs: number;
  catalogueCacheMs: number;
  now?: () => number;
  failureBackoffMs?: number;
}

export interface Checker {
  resolve(company: string, model: string): Promise<Resolution>;
  refreshInferenceIfStale(row: ModelRow): Promise<ModelRow>;
}

export function createChecker(opts: CheckerOptions): Checker {
  const now = opts.now ?? Date.now;
  const backoffMs = opts.failureBackoffMs ?? FAILURE_BACKOFF_MS;
  const iso = () => new Date(now()).toISOString();
  const key = (c: string, m: string) => `${c}/${m}`;

  // Shared catalogue ID set, fetched lazily and held for catalogueCacheMs.
  let idCache: { ids: Set<string>; at: number } | undefined;
  let idInFlight: Promise<Set<string> | null> | undefined;
  let idFailedAt: number | undefined;
  const endpointInFlight = new Map<string, Promise<ModelRow>>();
  const endpointFailedAt = new Map<string, number>();
  const inferenceInFlight = new Map<string, Promise<ModelRow>>();

  // null = indeterminate (outage / in backoff). OurSideError propagates.
  function getCatalogueIds(): Promise<Set<string> | null> {
    if (idCache && now() - idCache.at < opts.catalogueCacheMs)
      return Promise.resolve(idCache.ids);
    if (idInFlight) return idInFlight;
    if (idFailedAt !== undefined && now() - idFailedAt < backoffMs)
      return Promise.resolve(null);
    idInFlight = (async () => {
      try {
        const ids = await opts.openrouter.fetchCatalogue();
        idCache = { ids, at: now() };
        idFailedAt = undefined;
        return ids;
      } catch (err) {
        if (err instanceof UpstreamError) {
          idFailedAt = now();
          logger.warn(`Catalogue fetch failed: ${err.message}`);
          return null;
        }
        throw err;
      } finally {
        idInFlight = undefined;
      }
    })();
    return idInFlight;
  }

  function refreshEndpoints(row: ModelRow): Promise<ModelRow> {
    const k = key(row.company, row.model);
    const existing = endpointInFlight.get(k);
    if (existing) return existing;
    const failedAt = endpointFailedAt.get(k);
    if (failedAt !== undefined && now() - failedAt < backoffMs)
      return Promise.resolve(row);
    const p = (async () => {
      try {
        const count = await opts.openrouter.fetchProviderCount(k);
        dbSaveCatalogueResult(
          row.company,
          row.model,
          count > 0 ? "UP" : "DOWN",
          count,
          iso(),
        );
        endpointFailedAt.delete(k);
      } catch (err) {
        if (!(err instanceof UpstreamError)) throw err;
        endpointFailedAt.set(k, now());
        dbRecordCatalogueError(row.company, row.model, err.message, iso());
        logger.warn(`Provider count fetch failed for ${k}: ${err.message}`);
      } finally {
        endpointInFlight.delete(k);
      }
      return dbGetModel(row.company, row.model) ?? row;
    })();
    endpointInFlight.set(k, p);
    return p;
  }

  async function resolve(company: string, model: string): Promise<Resolution> {
    const k = key(company, model);
    let row = dbGetModel(company, model);
    // Fresh catalogue result: nothing to ask OpenRouter (acceptance 3).
    if (row && isFresh(row.catalogue_checked_at, now(), opts.intervalMs)) {
      return { kind: "ok", row };
    }

    const ids = await getCatalogueIds();
    if (ids === null) {
      return row ? { kind: "ok", row } : { kind: "unknown" };
    }

    if (!ids.has(k)) {
      if (!row) return { kind: "not_found" };
      // Delisted: DOWN, 0 providers, no probe.
      dbSaveCatalogueResult(company, model, "DOWN", 0, iso());
      row = dbGetModel(company, model) ?? row;
      return { kind: "ok", row };
    }

    if (!row) {
      dbInsertModel(company, model, iso());
      row = dbGetModel(company, model)!;
    }
    row = await refreshEndpoints(row);
    return { kind: "ok", row };
  }

  function refreshInferenceIfStale(row: ModelRow): Promise<ModelRow> {
    if (isFresh(row.inference_checked_at, now(), opts.intervalMs))
      return Promise.resolve(row);
    // Delisted or zero-provider (fresh catalogue DOWN): nothing to probe, don't spend money.
    if (
      row.catalogue_status === "DOWN" &&
      isFresh(row.catalogue_checked_at, now(), opts.intervalMs)
    ) {
      return Promise.resolve(row);
    }
    const k = key(row.company, row.model);
    const existing = inferenceInFlight.get(k);
    if (existing) return existing;
    const p = (async () => {
      // Run the catalogue refresh and the probe together, so a probing request pays for
      // the slower of the two, and both timestamps expire together (no stale status next
      // to a fresh inference). A DOWN model fails the probe fast and free.
      // Stamp the probe at start: it is slow, and stamping after it would make inference
      // outlive the catalogue result by the probe duration.
      const startedAt = iso();
      try {
        const [, result] = await Promise.all([
          refreshEndpoints(row),
          opts.openrouter.runProbe(k),
        ]);
        if (result.ok)
          dbSaveInferenceResult(row.company, row.model, "UP", null, startedAt);
        else
          dbSaveInferenceResult(
            row.company,
            row.model,
            "DOWN",
            result.reason,
            startedAt,
          );
      } finally {
        inferenceInFlight.delete(k);
      }
      return dbGetModel(row.company, row.model) ?? row;
    })();
    inferenceInFlight.set(k, p);
    return p;
  }

  return { resolve, refreshInferenceIfStale };
}
