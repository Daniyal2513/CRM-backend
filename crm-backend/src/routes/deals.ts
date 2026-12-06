import { Router } from "express";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { activities, contacts, deals, users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { HttpError, parse } from "../lib/http.js";
import { scope } from "../lib/scope.js";
import { authenticate, isPrivileged, requireRole } from "../middleware/auth.js";

const stage = z.enum(["prospecting", "discovery", "proposal", "negotiation", "won", "lost"]);
const shape = {
  company: z.string().trim().min(1).max(150),
  contactId: z.uuid().nullable().optional(),
  budgetCents: z.number().int().min(0).max(1_000_000_000_000),
  probability: z.number().int().min(0).max(100),
  stage, tag: z.string().trim().max(40).nullable().optional(), ownerId: z.uuid().optional(),
};
const createSchema = z.strictObject({ ...shape, stage: stage.default("prospecting"), budgetCents: shape.budgetCents.default(0), probability: shape.probability.default(0) });
const updateSchema = z.strictObject(shape).partial().refine((o) => Object.keys(o).length > 0, "empty update");
const idSchema = z.uuid();

export const dealsRouter = Router();
dealsRouter.use(authenticate);

async function checkContact(req: import("express").Request, contactId?: string | null) {
  if (!contactId) return;
  const [c] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, contactId), scope(contacts.orgId, contacts.ownerId, req.user!))).limit(1);
  if (!c) throw new HttpError(400, "invalid_contact");
}
async function resolveOwner(req: import("express").Request, ownerId?: string) {
  const u = req.user!;
  if (!ownerId || ownerId === u.id) return u.id;
  if (!isPrivileged(u)) throw new HttpError(403, "forbidden");
  const [o] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, ownerId), eq(users.orgId, u.orgId), eq(users.isActive, true))).limit(1);
  if (!o) throw new HttpError(400, "invalid_owner");
  return o.id;
}

dealsRouter.get("/", async (req, res) => {
  const data = await db.select({ ...getTableColumns(deals), contactName: contacts.name, ownerName: users.name })
    .from(deals)
    .leftJoin(contacts, eq(deals.contactId, contacts.id))
    .innerJoin(users, eq(deals.ownerId, users.id))
    .where(scope(deals.orgId, deals.ownerId, req.user!)).orderBy(desc(deals.createdAt)).limit(500);
  res.json({ data });
});

dealsRouter.post("/", async (req, res) => {
  const { ownerId, ...b } = parse(createSchema, req.body);
  await checkContact(req, b.contactId);
  const [d] = await db.insert(deals).values({ ...b, ownerId: await resolveOwner(req, ownerId), orgId: req.user!.orgId }).returning();
  await audit(req, "deal_created", { entity: "deal", entityId: d!.id });
  res.status(201).json(d);
});

dealsRouter.get("/:id", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const [d] = await db.select().from(deals).where(and(eq(deals.id, id), scope(deals.orgId, deals.ownerId, req.user!))).limit(1);
  if (!d) throw new HttpError(404, "not_found");
  res.json(d);
});

dealsRouter.patch("/:id", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const { ownerId, ...b } = parse(updateSchema, req.body);
  if (b.contactId) await checkContact(req, b.contactId);
  const set: Record<string, unknown> = { ...b, updatedAt: new Date() };
  if (ownerId !== undefined) set.ownerId = await resolveOwner(req, ownerId);
  if (b.stage) set.stageChangedAt = new Date();
  const [d] = await db.update(deals).set(set).where(and(eq(deals.id, id), scope(deals.orgId, deals.ownerId, req.user!))).returning();
  if (!d) throw new HttpError(404, "not_found");
  await audit(req, "deal_updated", { entity: "deal", entityId: id, meta: { fields: Object.keys(b) } });
  res.json(d);
});

// Kanban drag & drop
dealsRouter.patch("/:id/stage", async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const b = parse(z.strictObject({ stage }), req.body);
  const [d] = await db.update(deals).set({ stage: b.stage, stageChangedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(deals.id, id), scope(deals.orgId, deals.ownerId, req.user!))).returning();
  if (!d) throw new HttpError(404, "not_found");
  await db.insert(activities).values({ orgId: d.orgId, userId: req.user!.id, dealId: d.id, contactId: d.contactId, type: "deal", title: `${d.company} moved to ${b.stage}` });
  await audit(req, "deal_stage_changed", { entity: "deal", entityId: id, meta: { stage: b.stage } });
  res.json(d);
});

dealsRouter.delete("/:id", requireRole("admin", "manager"), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const [d] = await db.delete(deals).where(and(eq(deals.id, id), eq(deals.orgId, req.user!.orgId))).returning({ id: deals.id });
  if (!d) throw new HttpError(404, "not_found");
  await audit(req, "deal_deleted", { entity: "deal", entityId: id });
  res.status(204).end();
});
