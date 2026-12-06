import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { verifyAccessToken } from "../lib/tokens.js";

export type Role = "admin" | "manager" | "sales";
export interface AuthUser { id: string; orgId: string; role: Role; email: string; name: string }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

/**
 * Verifies the bearer token AND re-checks the user in the database on every request,
 * so deactivation, role changes and password changes take effect immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) throw new HttpError(401, "unauthorized");
  let claims;
  try { claims = verifyAccessToken(h.slice(7)); } catch { throw new HttpError(401, "unauthorized"); }

  const [u] = await db.select().from(users).where(eq(users.id, claims.sub)).limit(1);
  if (!u || !u.isActive || u.tokenVersion !== claims.tv) throw new HttpError(401, "unauthorized");

  req.user = { id: u.id, orgId: u.orgId, role: u.role, email: u.email, name: u.name };
  next();
}

export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user || !roles.includes(req.user.role)) throw new HttpError(403, "forbidden");
  next();
};

export const isPrivileged = (u: AuthUser) => u.role === "admin" || u.role === "manager";
