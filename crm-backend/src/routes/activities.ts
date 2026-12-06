import { Router } from "express";
import { and, desc, eq, getTableColumns } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { activities, contacts, deals } from "../db/schema.js";
import { HttpError, parse } from "../lib/http.js";
import { scope } from "../lib/scope.js";
import { authenticate } from "../middleware/auth.js";

const createSchema = z.strictObject({
  type: z.enum(["email", "call", "meeting", "note", "task"]), title: z.string().trim().min(1).max(200),
  body: z.string().trim().max(5000).nullable().optional(), contactId: z.uuid().nullable().optional(), dealId: z.uuid().nullable().optional(),
});
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });

export const activitiesRouter = Router();
activitiesRouter.use(authenticate);

activitiesRouter.get("/", async (req, res) => {
  const { limit } = parse(listSchema, req.query);
  res.json({ data: await db.select({ ...getTableColumns(activities), contactName: contacts.name })
    .from(activities).leftJoin(contacts, eq(activities.contactId, contacts.id))
    .where(scope(activities.orgId, activities.userId, req.user!)).orderBy(desc(activities.createdAt)).limit(limit) });
});

activitiesRouter.post("/", async (req, res) => {
  const b = parse(createSchema, req.body);
  const u = req.user!;
  if (b.contactId) {
    const [c] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, b.contactId), scope(contacts.orgId, contacts.ownerId, u))).limit(1);
    if (!c) throw new HttpError(400, "invalid_contact");
  }
  if (b.dealId) {
    const [d] = await db.select({ id: deals.id }).from(deals).where(and(eq(deals.id, b.dealId), scope(deals.orgId, deals.ownerId, u))).limit(1);
    if (!d) throw new HttpError(400, "invalid_deal");
  }
  const [a] = await db.insert(activities).values({ ...b, orgId: u.orgId, userId: u.id }).returning();
  res.status(201).json(a);
});
