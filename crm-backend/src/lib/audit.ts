import type { Request } from "express";
import { db } from "../db/index.js";
import { auditLogs } from "../db/schema.js";

interface AuditOpts { userId?: string | null; orgId?: string | null; entity?: string; entityId?: string; meta?: Record<string, unknown> }

/** Never throws: an audit failure must not break (or be used to break) the request. NEVER put secrets in meta. */
export async function audit(req: Request, action: string, o: AuditOpts = {}) {
  try {
    await db.insert(auditLogs).values({
      action, orgId: o.orgId ?? req.user?.orgId ?? null, userId: o.userId ?? req.user?.id ?? null,
      entity: o.entity, entityId: o.entityId, ip: req.ip, meta: o.meta ?? null,
    });
  } catch (e) {
    console.error("audit_write_failed", action, (e as Error).message);
  }
}
