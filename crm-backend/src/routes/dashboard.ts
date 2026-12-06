import { Router } from "express";
import { count, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { contacts, deals } from "../db/schema.js";
import { scope } from "../lib/scope.js";
import { authenticate } from "../middleware/auth.js";

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get("/summary", async (req, res) => {
  const u = req.user!;
  const [byStage, [contactCount]] = await Promise.all([
    db.select({ stage: deals.stage, deals: count(), valueCents: sql<number>`coalesce(sum(${deals.budgetCents}), 0)::float8` })
      .from(deals).where(scope(deals.orgId, deals.ownerId, u)).groupBy(deals.stage),
    db.select({ n: count() }).from(contacts).where(scope(contacts.orgId, contacts.ownerId, u)),
  ]);
  res.json({ contacts: contactCount?.n ?? 0, byStage });
});
