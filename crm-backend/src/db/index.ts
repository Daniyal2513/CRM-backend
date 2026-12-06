import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { config } from "../config.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: config.DB_POOL_MAX ?? (process.env.VERCEL ? 2 : 10),
  idleTimeoutMillis: 30_000,
  statement_timeout: 10_000,
  // Certificate verification stays ON. If the provider uses its own CA (e.g. Supabase), pass it via DATABASE_CA_CERT.
  ssl: config.DATABASE_SSL ? { rejectUnauthorized: true, ca: config.DATABASE_CA_CERT?.replace(/\\n/g, "\n") } : undefined,
});
if (process.env.VERCEL) attachDatabasePool(pool); // lets Vercel close idle connections before a function is frozen
export const db = drizzle(pool, { schema });
