// Creates the first organisation + admin. There is intentionally NO public sign-up endpoint.
import { eq } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import { organizations, users } from "../db/schema.js";
import { hashPassword } from "../lib/crypto.js";
import { passwordSchema } from "../routes/auth.js";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
if (!email || !password) { console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD"); process.exit(1); }
const pw = passwordSchema.safeParse(password);
if (!pw.success) { console.error("ADMIN_PASSWORD must be 12-128 characters"); process.exit(1); }

const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
if (existing) { console.log("Admin already exists."); }
else {
  const [org] = await db.insert(organizations).values({ name: process.env.ORG_NAME ?? "Divout" }).returning();
  await db.insert(users).values({ orgId: org!.id, email, name: "Admin", role: "admin", passwordHash: await hashPassword(password) });
  console.log(`Admin created: ${email}`);
}
await pool.end();
