import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../lib/http.js";
import { isProd } from "../config.js";

export const notFound = (_req: Request, res: Response) => { res.status(404).json({ error: "not_found" }); };

// Never leaks stack traces, SQL or internals to the client.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: "validation_error", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.code });
  const e = err as { type?: string; status?: number };
  if (e?.type === "entity.too.large") return res.status(413).json({ error: "payload_too_large" });
  if (e?.type === "entity.parse.failed" || e?.type === "encoding.unsupported") return res.status(400).json({ error: "bad_request" });
  console.error("unhandled_error", req.method, req.path, isProd ? (err as Error)?.message : err);
  res.status(500).json({ error: "internal_error" });
}
