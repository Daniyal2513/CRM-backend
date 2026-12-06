import { and, eq, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { AuthUser } from "../middleware/auth.js";

/**
 * Row-level access rule used by EVERY query on tenant data:
 *  - always restricted to the caller's organisation (tenant isolation)
 *  - "sales" additionally only sees rows they own (prevents IDOR between reps)
 */
export const scope = (orgCol: PgColumn, ownerCol: PgColumn, u: AuthUser): SQL =>
  and(eq(orgCol, u.orgId), u.role === "sales" ? eq(ownerCol, u.id) : undefined)!;
