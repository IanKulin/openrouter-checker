process.env.NODE_ENV ??= "production";

import express from "express";
import helmet from "helmet";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "./loadConfig.ts";
import logger from "./logger.ts";
import healthRouter from "./routes/health.ts";
import { createApiRouter } from "./routes/api.ts";
import { createWebRouter } from "./routes/web.ts";
import { createChecker } from "./services/model-checker.ts";
import { createOpenRouter, OurSideError } from "./services/openrouter.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

// No side effects: no listen, no DB open.
export function createApp(config: Config): express.Express {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.set("view engine", "ejs");
  app.set("views", path.join(here, "views"));

  const publicDir = path.join(here, "..", "public");
  const stylePath = path.join(publicDir, "css", "style.css");
  app.locals.cssVersion = createHash("sha256")
    .update(readFileSync(stylePath))
    .digest("hex")
    .slice(0, 10);

  app.use(helmet());
  app.get("/css/style.css", (_req, res) => {
    res.sendFile(stylePath, { maxAge: ONE_YEAR_MS, immutable: true });
  });
  app.use(express.static(publicDir));

  const openrouter = createOpenRouter({
    baseUrl: config.openrouterBaseUrl,
    apiKey: config.openrouterApiKey,
    catalogueTimeoutMs: config.catalogueTimeoutMs,
    inferenceTimeoutMs: config.inferenceTimeoutMs,
  });
  const checker = createChecker({
    openrouter,
    intervalMs: config.checkIntervalMs,
    catalogueCacheMs: config.catalogueCacheMs,
    failureBackoffMs: config.failureBackoffMs,
  });

  app.use(healthRouter);
  app.use(
    createApiRouter({
      checker,
      appApiKey: config.appApiKey,
      intervalMs: config.checkIntervalMs,
      privateLimitPerMin: config.privateRateLimitPerMin,
      publicLimitPerMin: config.publicRateLimitPerMin,
    }),
  );
  app.use(
    createWebRouter({
      intervalMs: config.checkIntervalMs,
      checker,
      refreshLimitPerMin: config.publicRateLimitPerMin,
    }),
  );

  app.use((_req, _res, next) => {
    next(Object.assign(new Error("Not found"), { status: 404 }));
  });

  app.use(
    (
      err: Error & { status?: number },
      req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 4 args mark an error handler
      _next: express.NextFunction,
    ) => {
      logger.error(`${req.method} ${req.url} — ${err.message}`);
      // Our-side upstream failures (bad key / no credit) are a 500 with a generic body.
      const status = err instanceof OurSideError ? 500 : (err.status ?? 500);
      if (req.path.startsWith("/v1/")) {
        const code =
          err instanceof OurSideError
            ? "upstream_config"
            : status === 404
              ? "not_found"
              : status === 400
                ? "bad_request"
                : "internal_error";
        res.status(status).json({
          error: code,
          message: status === 404 ? "Not found." : "Something went wrong.",
        });
        return;
      }
      const message =
        process.env.NODE_ENV === "development"
          ? (err.stack ?? err.message)
          : status === 404
            ? "Page not found."
            : "Something went wrong.";
      res.status(status).render("error", { title: "Error", status, message });
    },
  );

  return app;
}
