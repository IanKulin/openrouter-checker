import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { requireApiKey } from "../middleware/requireApiKey.ts";
import type { Checker } from "../services/model-checker.ts";
import { parseModelId } from "../services/modelId.ts";
import { deriveView, unknownView } from "../services/status.ts";

export interface ApiDeps {
  checker: Checker;
  appApiKey: string;
  intervalMs: number;
  privateLimitPerMin: number;
  publicLimitPerMin: number;
  now?: () => number;
}

const limiter = (limit: number) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many requests." },
  });

export function createApiRouter(deps: ApiDeps): Router {
  const router = Router();
  const now = deps.now ?? Date.now;

  async function handle(req: Request, res: Response, probe: boolean) {
    const parsed = parseModelId(req.params.company, req.params.model);
    if (!parsed.ok) {
      res
        .status(400)
        .json({ error: "invalid_model_id", message: "Invalid model ID." });
      return;
    }
    const r = await deps.checker.resolve(parsed.company, parsed.model);
    if (r.kind === "not_found") {
      res.status(404).json({
        error: "model_not_found",
        message: "Model not found in the OpenRouter catalogue.",
      });
      return;
    }
    if (r.kind === "unknown") {
      res.json(unknownView(parsed.company, parsed.model));
      return;
    }
    const row = probe
      ? await deps.checker.refreshInferenceIfStale(r.row)
      : r.row;
    res.json(deriveView(row, now(), deps.intervalMs));
  }

  // Registered first so it can't be shadowed by the public route.
  router.get(
    "/v1/private/:company/:model",
    limiter(deps.privateLimitPerMin),
    requireApiKey(deps.appApiKey),
    (req, res) => handle(req, res, true),
  );
  router.get(
    "/v1/:company/:model",
    limiter(deps.publicLimitPerMin),
    (req, res) => handle(req, res, false),
  );
  return router;
}
