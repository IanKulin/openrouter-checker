import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { pingDb } from "../db.ts";

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

const healthRouter = Router();

healthRouter.get("/health", limiter, (_req, res) => {
  const database_okay = pingDb();
  res.status(database_okay ? 200 : 503).json({ app_okay: true, database_okay });
});

export default healthRouter;
