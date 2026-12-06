import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { hashPassword } from "../lib/crypto.js";
import { HttpError, parse } from "../lib/http.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { passwordSchema, revokeAll } from "./auth.js";

const safe = { id: users.id, name: users.name, email: users.email, role: users.role, isActive: users.isActive, createdAt: users.createdAt };
const role = z.enum(["admin", "manager", "sales"]);
const idSchema = z.uuid();

export const usersRouter = Router();
usersRouter.use(authenticate, requireRole("admin")); // user management is admin-only

usersRouter.get("/", async (req, res) => {
  res.json({ data: await db.select(safe).from(users).where(eq(users.orgId, req.user!.orgId)).orderBy(users.createdAt) });
});

usersRouter.post("/", async (req, res) => {
  const b = parse(z.strictObject({
    name: z.string().trim().min(1).max(100), email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    role, password: passwordSchema,
  }), req.body);
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, b.email)).limit(1);
  if (exists) throw new HttpError(409, "email_in_use");
  const [u] = await db.insert(users).values({ orgId: req.user!.orgId, name: b.name, email: b.email, role: b.role, passwordHash: await hashPassword(b.password) }).returning(safe);
  await audit(req, "user_created", { entity: "user", entityId: u!.id, meta: { role: b.role } });
  res.status(201).json(u);
});

usersRouter.patch("/:id", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const b = parse(z.strictObject({ name: z.string().trim().min(1).max(100), role, isActive: z.boolean() }).partial().refine((o) => Object.keys(o).length > 0, "empty update"), req.body);
  if (id === req.user!.id && (b.role !== undefined && b.role !== "admin" || b.isActive === false)) throw new HttpError(400, "cannot_demote_or_deactivate_self");

  const [u] = await db.update(users).set({
    ...b,
    // role/active changes invalidate every outstanding access token immediately
    ...(b.role !== undefined || b.isActive !== undefined ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
  }).where(and(eq(users.id, id), eq(users.orgId, req.user!.orgId))).returning(safe);
  if (!u) throw new HttpError(404, "not_found");
  if (b.role !== undefined || b.isActive !== undefined) await revokeAll(id);
  await audit(req, "user_updated", { entity: "user", entityId: id, meta: { fields: Object.keys(b) } });
  res.json(u);
});

usersRouter.post("/:id/reset-password", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const { password } = parse(z.strictObject({ password: passwordSchema }), req.body);
  const [u] = await db.update(users).set({ passwordHash: await hashPassword(password), tokenVersion: sql`${users.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null })
    .where(and(eq(users.id, id), eq(users.orgId, req.user!.orgId))).returning({ id: users.id });
  if (!u) throw new HttpError(404, "not_found");
  await revokeAll(id);
  await audit(req, "user_password_reset", { entity: "user", entityId: id });
  res.status(204).end();
});
