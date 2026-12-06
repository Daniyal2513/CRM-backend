import { pgTable, pgEnum, uuid, text, boolean, integer, bigint, timestamp, jsonb, index } from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["admin", "manager", "sales"]);
export const stageEnum = pgEnum("deal_stage", ["prospecting", "discovery", "proposal", "negotiation", "won", "lost"]);
export const activityTypeEnum = pgEnum("activity_type", ["email", "call", "meeting", "note", "task", "deal"]);
export const leadSourceEnum = pgEnum("lead_source", ["manual", "referral", "website"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull().default("sales"),
  isActive: boolean("is_active").notNull().default(true),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  tokenVersion: integer("token_version").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("users_org_idx").on(t.orgId)]);

export const refreshTokens = pgTable("refresh_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  familyId: uuid("family_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("rt_family_idx").on(t.familyId), index("rt_user_idx").on(t.userId)]);

export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  company: text("company").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  source: leadSourceEnum("source").notNull().default("manual"),
  referredBy: text("referred_by"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("contacts_org_owner_idx").on(t.orgId, t.ownerId)]);

export const deals = pgTable("deals", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  company: text("company").notNull(),
  budgetCents: bigint("budget_cents", { mode: "number" }).notNull().default(0),
  probability: integer("probability").notNull().default(0),
  stage: stageEnum("stage").notNull().default("prospecting"),
  tag: text("tag"),
  stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("deals_org_stage_idx").on(t.orgId, t.stage), index("deals_owner_idx").on(t.ownerId)]);

export const activities = pgTable("activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  type: activityTypeEnum("type").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  createdAt: createdAt(),
}, (t) => [index("activities_org_user_idx").on(t.orgId, t.userId)]);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id"),
  userId: uuid("user_id"),
  action: text("action").notNull(),
  entity: text("entity"),
  entityId: text("entity_id"),
  ip: text("ip"),
  meta: jsonb("meta"),
  createdAt: createdAt(),
}, (t) => [index("audit_org_idx").on(t.orgId, t.createdAt)]);

// Counters for login/refresh rate limiting. Stored in the DB so limits hold across serverless instances.
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  hits: integer("hits").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
}).enableRLS();
