import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { HttpError } from "../lib/http.js";

/**
 * CSRF defence for cookie-authenticated endpoints (/refresh, /logout):
 * the browser-supplied Origin header must exactly match the allow-list.
 */
export function requireTrustedOrigin(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (!origin || !config.CORS_ORIGINS.includes(origin)) throw new HttpError(403, "forbidden_origin");
  next();
}
