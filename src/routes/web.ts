import express, { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { dbGetModel, dbListRecentModels } from "../db.ts";
import type { Checker } from "../services/model-checker.ts";
import { MODEL_ID_MAX } from "../constants.ts";
import { parseModelId, parseModelIdString } from "../services/modelId.ts";
import { deriveView, isFresh, type ModelRow } from "../services/status.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WebDeps {
  intervalMs: number;
  checker: Checker;
  refreshLimitPerMin: number;
  now?: () => number;
}

export function createWebRouter(deps: WebDeps): Router {
  const router = Router();
  const now = deps.now ?? Date.now;

  // Show the last known result with its timestamp (the stale flag says how old it is),
  // rather than the API's UNKNOWN-when-stale view.
  const present = (row: ModelRow) => ({
    ...deriveView(row, now(), deps.intervalMs),
    status: row.inference_status === "DOWN" ? "DOWN" : row.catalogue_status,
    inference: row.inference_status,
    statusStale: !isFresh(row.catalogue_checked_at, now(), deps.intervalMs),
    inferenceStale: !isFresh(row.inference_checked_at, now(), deps.intervalMs),
  });

  function renderModels(
    res: Response,
    status = 200,
    form: { error?: string; value?: string } = {},
  ) {
    const rows = dbListRecentModels(new Date(now() - DAY_MS).toISOString());
    res.status(status).render("index", {
      title: "Models",
      models: rows.map(present),
      error: form.error ?? null,
      value: form.value ?? "",
      modelIdMax: MODEL_ID_MAX,
    });
  }

  router.get("/models", (_req, res) => renderModels(res));

  // Shared budget per IP for the two unauthenticated POSTs.
  const postLimiter = rateLimit({
    windowMs: 60_000,
    limit: deps.refreshLimitPerMin,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });

  // Catalogue check only (free); never probes inference. No CSRF token: see IMPLEMENTATION.md §1.
  router.post(
    "/models/check",
    postLimiter,
    express.urlencoded({ extended: false, limit: "1kb" }),
    async (req, res, next) => {
      try {
        const raw: unknown = req.body?.model;
        const value = typeof raw === "string" ? raw.slice(0, MODEL_ID_MAX) : "";
        const parsed = parseModelIdString(raw);
        if (!parsed.ok)
          return renderModels(res, 400, {
            error:
              "Enter a model ID as company/model, e.g. anthropic/claude-sonnet-4.",
            value,
          });
        const r = await deps.checker.resolve(parsed.company, parsed.model);
        if (r.kind === "not_found")
          return renderModels(res, 404, {
            error: "Model not found in the OpenRouter catalogue.",
            value,
          });
        if (r.kind === "unknown")
          return renderModels(res, 503, {
            error: "OpenRouter can't be reached right now, try again shortly.",
            value,
          });
        res.redirect(
          303,
          `/models/${encodeURIComponent(parsed.company)}/${encodeURIComponent(parsed.model)}`,
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // Catalogue check only (free); never probes inference. Skipped if already fresh.
  router.post(
    "/models/:company/:model/refresh",
    postLimiter,
    async (req, res, next) => {
      try {
        const parsed = parseModelId(req.params.company, req.params.model);
        if (!parsed.ok || !dbGetModel(parsed.company, parsed.model))
          return next(Object.assign(new Error("Not found"), { status: 404 }));
        await deps.checker.resolve(parsed.company, parsed.model);
        res.redirect(303, "/models");
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/", (req, res) => {
    res.render("docs", {
      title: "API",
      baseUrl: `${req.protocol}://${req.get("host")}`,
      intervalSeconds: Math.round(deps.intervalMs / 1000),
    });
  });

  // Read-only: never calls OpenRouter, never inserts.
  router.get("/models/:company/:model", (req, res, next) => {
    const parsed = parseModelId(req.params.company, req.params.model);
    const row = parsed.ok
      ? dbGetModel(parsed.company, parsed.model)
      : undefined;
    if (!row)
      return next(Object.assign(new Error("Not found"), { status: 404 }));
    res.render("model", {
      title: `${row.company}/${row.model}`,
      m: present(row),
      lastCatalogueError: row.last_catalogue_error,
      lastInferenceError: row.last_inference_error,
      createdAt: row.created_at,
    });
  });

  return router;
}
