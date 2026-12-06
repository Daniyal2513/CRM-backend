import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { config, isProd } from "../config.js";
import { db } from "../db/index.js";
import { refreshTokens, users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { dummyHash, hashPassword, randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { HttpError, parse } from "../lib/http.js";
import { signAccessToken } from "../lib/tokens.js";
import { PgRateLimitStore } from "../lib/pg-rate-limit-store.js";
import { authenticate } from "../middleware/auth.js";
import { requireTrustedOrigin } from "../middleware/origin.js";

const COOKIE = "crm_rt";
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;
export const passwordSchema = z.string().min(12, "min 12 characters").max(128);

const cookieOpts = () => ({
  httpOnly: true, secure: isProd || config.COOKIE_SAMESITE === "none", sameSite: config.COOKIE_SAMESITE,
  path: "/api/auth", maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
});

async function issueRefresh(res: Response, userId: string, familyId: string = crypto.randomUUID()) {
  const raw = randomToken();
  await db.insert(refreshTokens).values({
    userId, familyId, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
  });
  res.cookie(COOKIE, raw, cookieOpts());
}

const revokeAll = (userId: string) =>
  db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));

export function authRouter(opts: { loginRateLimit: number }) {
  const r = Router();
  const loginLimiter = rateLimit({ store: new PgRateLimitStore("login"), windowMs: 15 * 60_000, limit: opts.loginRateLimit, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "too_many_attempts" } });
  const refreshLimiter = rateLimit({ store: new PgRateLimitStore("refresh"), windowMs: 15 * 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "too_many_attempts" } });

  r.post("/login", loginLimiter, async (req: Request, res: Response) => {
    const { email, password } = parse(z.strictObject({
      email: z.string().trim().toLowerCase().max(254), password: z.string().min(1).max(128),
    }), req.body);

    const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    // Always run one Argon2 verification (real or dummy hash) so timing doesn't reveal whether the email exists.
    const ok = await verifyPassword(u ? u.passwordHash : await dummyHash(), password);
    const locked = !!u?.lockedUntil && u.lockedUntil > new Date();

    if (!u || !u.isActive || locked || !ok) {
      if (u && !locked) {
        const [upd] = await db.update(users).set({
          failedLogins: sql`${users.failedLogins} + 1`,
          lockedUntil: sql`CASE WHEN ${users.failedLogins} + 1 >= ${MAX_FAILED} THEN now() + ${LOCK_MS / 1000} * interval '1 second' ELSE ${users.lockedUntil} END`,
        }).where(eq(users.id, u.id)).returning({ n: users.failedLogins });
        if (upd && upd.n >= MAX_FAILED) await db.update(users).set({ failedLogins: 0 }).where(eq(users.id, u.id));
      }
      await audit(req, "login_failed", { userId: u?.id ?? null, orgId: u?.orgId ?? null, meta: { email: email.slice(0, 254), locked } });
      throw new HttpError(401, "invalid_credentials"); // identical response for every failure reason
    }

    await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, u.id));
    await issueRefresh(res, u.id);
    await audit(req, "login_success", { userId: u.id, orgId: u.orgId });
    res.json({ accessToken: signAccessToken(u.id, u.tokenVersion), user: { id: u.id, name: u.name, email: u.email, role: u.role } });
  });

  // Refresh-token rotation with reuse detection.
  r.post("/refresh", refreshLimiter, requireTrustedOrigin, async (req, res) => {
    const raw = req.cookies?.[COOKIE];
    if (typeof raw !== "string" || raw.length > 200) throw new HttpError(401, "unauthorized");
    const [t] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(raw))).limit(1);
    if (!t) { res.clearCookie(COOKIE, { path: "/api/auth" }); throw new HttpError(401, "unauthorized"); }

    // Atomically claim the token; if it was already used, someone is replaying a stolen token -> kill the whole family.
    const [claimed] = await db.update(refreshTokens).set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.id, t.id), isNull(refreshTokens.revokedAt))).returning({ id: refreshTokens.id });
    if (!claimed) {
      await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, t.familyId), isNull(refreshTokens.revokedAt)));
      const [owner] = await db.select({ orgId: users.orgId }).from(users).where(eq(users.id, t.userId)).limit(1);
      await audit(req, "refresh_reuse_detected", { userId: t.userId, orgId: owner?.orgId ?? null });
      res.clearCookie(COOKIE, { path: "/api/auth" });
      throw new HttpError(401, "unauthorized");
    }
    const [u] = await db.select().from(users).where(eq(users.id, t.userId)).limit(1);
    if (t.expiresAt < new Date() || !u || !u.isActive) { res.clearCookie(COOKIE, { path: "/api/auth" }); throw new HttpError(401, "unauthorized"); }

    await issueRefresh(res, u.id, t.familyId);
    res.json({ accessToken: signAccessToken(u.id, u.tokenVersion), user: { id: u.id, name: u.name, email: u.email, role: u.role } });
  });

  r.post("/logout", requireTrustedOrigin, async (req, res) => {
    const raw = req.cookies?.[COOKIE];
    if (typeof raw === "string" && raw.length <= 200) {
      const [t] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(raw))).limit(1);
      if (t) await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, t.familyId), isNull(refreshTokens.revokedAt)));
    }
    res.clearCookie(COOKIE, { path: "/api/auth" });
    res.status(204).end();
  });

  r.get("/me", authenticate, (req, res) => { res.json({ user: req.user }); });

  r.post("/change-password", authenticate, async (req, res) => {
    const { currentPassword, newPassword } = parse(z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }), req.body);
    const [u] = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
    if (!u || !(await verifyPassword(u.passwordHash, currentPassword))) throw new HttpError(401, "invalid_credentials");
    if (currentPassword === newPassword) throw new HttpError(400, "password_unchanged");
    await db.update(users).set({ passwordHash: await hashPassword(newPassword), tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, u.id));
    await revokeAll(u.id); // every session everywhere must log in again
    await audit(req, "password_changed", { entity: "user", entityId: u.id });
    res.clearCookie(COOKIE, { path: "/api/auth" });
    res.status(204).end();
  });

  return r;
}
export { revokeAll };
