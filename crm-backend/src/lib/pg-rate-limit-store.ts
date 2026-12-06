import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import { eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { rateLimits } from "../db/schema.js";

/**
 * express-rate-limit store backed by Postgres. In-memory counters don't work on serverless
 * (each instance has its own memory), so the brute-force limits on /login and /refresh live in the DB.
 * One atomic upsert per request; the window resets when reset_at has passed.
 */
export class PgRateLimitStore implements Store {
  private windowMs = 60_000;
  constructor(private readonly ns: string) {}
  private k = (key: string) => `${this.ns}:${key}`.slice(0, 200);

  init(options: Options) { this.windowMs = options.windowMs; }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const secs = this.windowMs / 1000;
    const [row] = await db.insert(rateLimits)
      .values({ key: this.k(key), hits: 1, resetAt: sql`now() + ${secs} * interval '1 second'` })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          hits: sql`CASE WHEN ${rateLimits.resetAt} <= now() THEN 1 ELSE ${rateLimits.hits} + 1 END`,
          resetAt: sql`CASE WHEN ${rateLimits.resetAt} <= now() THEN now() + ${secs} * interval '1 second' ELSE ${rateLimits.resetAt} END`,
        },
      })
      .returning({ hits: rateLimits.hits, resetAt: rateLimits.resetAt });
    return { totalHits: row!.hits, resetTime: row!.resetAt };
  }

  async decrement(key: string) {
    await db.update(rateLimits).set({ hits: sql`GREATEST(${rateLimits.hits} - 1, 0)` }).where(eq(rateLimits.key, this.k(key)));
  }

  async resetKey(key: string) {
    await db.delete(rateLimits).where(eq(rateLimits.key, this.k(key)));
  }
}
