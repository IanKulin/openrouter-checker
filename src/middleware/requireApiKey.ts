import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const sha256 = (s: string) => createHash("sha256").update(s).digest();

// SHA-256 both sides: fixed-length digests, so timingSafeEqual can't throw and length doesn't leak.
export function checkBearer(
  header: string | undefined,
  expected: string,
): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return false;
  return timingSafeEqual(sha256(m[1]), sha256(expected));
}

export function requireApiKey(expected: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!checkBearer(req.get("authorization"), expected)) {
      res.status(401).json({
        error: "unauthorized",
        message: "Missing or invalid API key.",
      });
      return;
    }
    next();
  };
}
