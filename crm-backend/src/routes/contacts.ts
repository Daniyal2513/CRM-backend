import { Router } from "express";
import { and, count, desc, eq, getTableColumns, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { contacts, users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { escapeLike, HttpError, parse } from "../lib/http.js";
import { scope } from "../lib/scope.js";
import { authenticate, isPrivileged, requireRole } from "../middleware/auth.js";

const shape = {
  company: z.string().trim().min(1).max(150), name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(30).regex(/^[0-9+()\-.\s]*$/, "invalid phone").nullable().optional(),
  source: z.enum(["manual", "referral", "website"]).default("manual"),
  referredBy: z.string().trim().max(100).nullable().optional(),
  ownerId: z.uuid().optional(),
};
const createSchema = z.strictObject(shape);
const updateSchema = z.strictObject(shape).partial().refine((o) => Object.keys(o).length > 0, "empty update");
const listSchema = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });
const idSchema = z.uuid();

export const contactsRouter = Router();
contactsRouter.use(authenticate);

/** Owner must be an active user in the SAME organisation; only managers/admins may assign others. */
async function resolveOwner(req: import("express").Request, ownerId?: string) {
  const u = req.user!;
  if (!ownerId || ownerId === u.id) return u.id;
  if (!isPrivileged(u)) throw new HttpError(403, "forbidden");
  const [o] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, ownerId), eq(users.orgId, u.orgId), eq(users.isActive, true))).limit(1);
  if (!o) throw new HttpError(400, "invalid_owner");
  return o.id;
}

contactsRouter.get("/", async (req, res) => {
  const { q, page, limit } = parse(listSchema, req.query);
  const search = q ? or(ilike(contacts.name, `%${escapeLike(q)}%`), ilike(contacts.company, `%${escapeLike(q)}%`), ilike(contacts.email, `%${escapeLike(q)}%`)) : undefined;
  const where = and(scope(contacts.orgId, contacts.ownerId, req.user!), search);
  const [rows, [total]] = await Promise.all([
    db.select({
      ...getTableColumns(contacts),
      // Literal qualifiers on purpose: drizzle drops table prefixes in single-table selects, which would make the subquery ambiguous.
      latestStage: sql<string | null>`(select d.stage from deals d where d.contact_id = contacts.id and d.org_id = contacts.org_id order by d.created_at desc limit 1)`,
    }).from(contacts).where(where).orderBy(desc(contacts.createdAt)).limit(limit).offset((page - 1) * limit),
    db.select({ n: count() }).from(contacts).where(where),
  ]);
  res.json({ data: rows, page, limit, total: total?.n ?? 0 });
});

contactsRouter.post("/", async (req, res) => {
  const b = parse(createSchema, req.body);
  const ownerId = await resolveOwner(req, b.ownerId);
  const { ownerId: _ignored, ...rest } = b;
  const [c] = await db.insert(contacts).values({ ...rest, ownerId, orgId: req.user!.orgId }).returning();
  await audit(req, "contact_created", { entity: "contact", entityId: c!.id });
  res.status(201).json(c);
});

contactsRouter.get("/:id", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const [c] = await db.select().from(contacts).where(and(eq(contacts.id, id), scope(contacts.orgId, contacts.ownerId, req.user!))).limit(1);
  if (!c) throw new HttpError(404, "not_found"); // 404 (not 403) so IDs of other people's records aren't confirmable
  res.json(c);
});

contactsRouter.patch("/:id", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const b = parse(updateSchema, req.body);
  const { ownerId, ...rest } = b;
  const set: Record<string, unknown> = { ...rest, updatedAt: new Date() };
  if (ownerId !== undefined) set.ownerId = await resolveOwner(req, ownerId);
  const [c] = await db.update(contacts).set(set).where(and(eq(contacts.id, id), scope(contacts.orgId, contacts.ownerId, req.user!))).returning();
  if (!c) throw new HttpError(404, "not_found");
  await audit(req, "contact_updated", { entity: "contact", entityId: id, meta: { fields: Object.keys(b) } });
  res.json(c);
});

contactsRouter.delete("/:id", requireRole("admin", "manager"), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const [c] = await db.delete(contacts).where(and(eq(contacts.id, id), eq(contacts.orgId, req.user!.orgId))).returning({ id: contacts.id });
  if (!c) throw new HttpError(404, "not_found");
  await audit(req, "contact_deleted", { entity: "contact", entityId: id });
  res.status(204).end();
});
