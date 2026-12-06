import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { createApp } from "../src/create-app.js";
import { db } from "../src/db/index.js";
import { auditLogs, organizations, rateLimits, users } from "../src/db/schema.js";
import { hashPassword } from "../src/lib/crypto.js";

const app = createApp({ loginRateLimit: 1000 });
const ORIGIN = "http://localhost:5173";
const PW = "Correct-Horse-Battery-9";

async function mkUser(orgId: string, email: string, role: "admin" | "manager" | "sales") {
  const [u] = await db.insert(users).values({ orgId, email, name: email.split("@")[0]!, role, passwordHash: await hashPassword(PW) }).returning();
  return u!;
}
async function login(email: string, password = PW) {
  const r = await request(app).post("/api/auth/login").send({ email, password });
  const cookie = (r.headers["set-cookie"] as unknown as string[] | undefined)?.[0]?.split(";")[0];
  return { res: r, token: r.body.accessToken as string, cookie: cookie as string };
}
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

let org1: string, org2: string;
let admin: Awaited<ReturnType<typeof mkUser>>, salesA: Awaited<ReturnType<typeof mkUser>>, salesB: Awaited<ReturnType<typeof mkUser>>, admin2: Awaited<ReturnType<typeof mkUser>>;
let tAdmin: string, tA: string, tB: string, tAdmin2: string;
let contactA: string;

beforeAll(async () => {
  [{ id: org1 }, { id: org2 }] = (await db.insert(organizations).values([{ name: "Org1" }, { name: "Org2" }]).returning()) as { id: string }[];
  admin = await mkUser(org1, "admin@o1.test", "admin");
  salesA = await mkUser(org1, "a@o1.test", "sales");
  salesB = await mkUser(org1, "b@o1.test", "sales");
  admin2 = await mkUser(org2, "admin@o2.test", "admin");
  tAdmin = (await login("admin@o1.test")).token; tA = (await login("a@o1.test")).token;
  tB = (await login("b@o1.test")).token; tAdmin2 = (await login("admin@o2.test")).token;
  const c = await request(app).post("/api/contacts").set(as(tA)).send({ company: "Acme", name: "Alice", email: "alice@acme.test" });
  contactA = c.body.id;
});

describe("authentication", () => {
  it("returns a short-lived token, httpOnly cookie and never the hash", async () => {
    const { res } = await login("a@o1.test");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/hash|\$argon2/i);
    const sc = (res.headers["set-cookie"] as unknown as string[])[0]!;
    expect(sc).toMatch(/HttpOnly/i); expect(sc).toMatch(/SameSite=Strict/i);
  });

  it("gives identical responses for wrong password and unknown email (no user enumeration)", async () => {
    const a = await request(app).post("/api/auth/login").send({ email: "a@o1.test", password: "wrong-wrong-wrong" });
    const b = await request(app).post("/api/auth/login").send({ email: "nobody@o1.test", password: "wrong-wrong-wrong" });
    expect(a.status).toBe(401); expect(b.status).toBe(401); expect(a.body).toEqual(b.body);
  });

  it("locks the account after 5 failures, even for the correct password", async () => {
    await mkUser(org1, "victim@o1.test", "sales");
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").send({ email: "victim@o1.test", password: "bad-bad-bad-bad" });
    const r = await request(app).post("/api/auth/login").send({ email: "victim@o1.test", password: PW });
    expect(r.status).toBe(401);
  });

  it("rate-limits login attempts per IP", async () => {
    await db.delete(rateLimits); // counters are stored in the DB now
    const limited = createApp({ loginRateLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(limited).post("/api/auth/login").send({ email: "x@x.test", password: "nope-nope-nope" })).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
  });

  it("rejects requests without a token, with forged tokens, and with alg=none", async () => {
    for (const p of ["/api/contacts", "/api/deals", "/api/activities", "/api/users", "/api/dashboard/summary", "/api/auth/me"]) {
      expect((await request(app).get(p)).status).toBe(401);
    }
    const forged = jwt.sign({ tv: 0 }, "attacker-secret-attacker-secret-1234", { subject: salesA.id, issuer: "divout-crm", audience: "divout-crm-api" });
    expect((await request(app).get("/api/contacts").set(as(forged))).status).toBe(401);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: admin.id, tv: 0, iss: "divout-crm", aud: "divout-crm-api" })).toString("base64url")}.`;
    expect((await request(app).get("/api/users").set(as(none))).status).toBe(401);
  });

  it("rotates refresh tokens and kills the whole family when an old one is replayed", async () => {
    const { cookie } = await login("a@o1.test");
    const r1 = await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", cookie);
    expect(r1.status).toBe(200);
    const newCookie = (r1.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
    const replay = await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", cookie);
    expect(replay.status).toBe(401);
    const afterReplay = await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", newCookie);
    expect(afterReplay.status).toBe(401); // stolen-token scenario: legit session is revoked too
  });

  it("refuses cookie endpoints from untrusted origins (CSRF)", async () => {
    const { cookie } = await login("a@o1.test");
    expect((await request(app).post("/api/auth/refresh").set("Origin", "https://evil.example").set("Cookie", cookie)).status).toBe(403);
    expect((await request(app).post("/api/auth/refresh").set("Cookie", cookie)).status).toBe(403);
  });

  it("changing the password invalidates old access and refresh tokens", async () => {
    await mkUser(org1, "pw@o1.test", "sales");
    const s = await login("pw@o1.test");
    const ch = await request(app).post("/api/auth/change-password").set(as(s.token)).send({ currentPassword: PW, newPassword: "Another-Strong-Pass-77" });
    expect(ch.status).toBe(204);
    expect((await request(app).get("/api/auth/me").set(as(s.token))).status).toBe(401);
    expect((await request(app).post("/api/auth/refresh").set("Origin", ORIGIN).set("Cookie", s.cookie)).status).toBe(401);
    expect((await login("pw@o1.test", "Another-Strong-Pass-77")).res.status).toBe(200);
  });
});

describe("authorization", () => {
  it("blocks IDOR: a rep cannot read, edit or delete another rep's contact", async () => {
    expect((await request(app).get(`/api/contacts/${contactA}`).set(as(tB))).status).toBe(404);
    expect((await request(app).patch(`/api/contacts/${contactA}`).set(as(tB)).send({ name: "Hacked" })).status).toBe(404);
    expect((await request(app).delete(`/api/contacts/${contactA}`).set(as(tB))).status).toBe(403);
    expect((await request(app).get("/api/contacts").set(as(tB))).body.total).toBe(0);
    expect((await request(app).get(`/api/contacts/${contactA}`).set(as(tA))).status).toBe(200);
  });

  it("lets managers/admins see everything in their org", async () => {
    expect((await request(app).get(`/api/contacts/${contactA}`).set(as(tAdmin))).status).toBe(200);
  });

  it("isolates tenants: another organisation's admin sees nothing and cannot assign owners across orgs", async () => {
    expect((await request(app).get(`/api/contacts/${contactA}`).set(as(tAdmin2))).status).toBe(404);
    expect((await request(app).get("/api/contacts").set(as(tAdmin2))).body.total).toBe(0);
    const r = await request(app).post("/api/contacts").set(as(tAdmin2)).send({ company: "X", name: "Y", email: "y@x.test", ownerId: salesA.id });
    expect(r.status).toBe(400);
    expect((await request(app).patch(`/api/users/${salesA.id}`).set(as(tAdmin2)).send({ role: "admin" })).status).toBe(404);
  });

  it("stops privilege escalation and mass assignment", async () => {
    expect((await request(app).post("/api/users").set(as(tA)).send({ name: "x", email: "x@o1.test", role: "admin", password: PW })).status).toBe(403);
    expect((await request(app).post("/api/contacts").set(as(tA)).send({ company: "X", name: "Y", email: "y@x.test", orgId: org2 })).status).toBe(400);
    expect((await request(app).patch(`/api/contacts/${contactA}`).set(as(tA)).send({ id: crypto.randomUUID() })).status).toBe(400);
    expect((await request(app).post("/api/contacts").set(as(tA)).send({ company: "X", name: "Y", email: "y@x.test", ownerId: salesB.id })).status).toBe(403);
  });

  it("cannot attach a deal to somebody else's contact", async () => {
    const r = await request(app).post("/api/deals").set(as(tB)).send({ company: "Acme", contactId: contactA, budgetCents: 100, probability: 10 });
    expect(r.status).toBe(400);
  });

  it("deactivation and role changes take effect immediately; admins cannot lock themselves out", async () => {
    const victim = await mkUser(org1, "temp@o1.test", "sales");
    const t = (await login("temp@o1.test")).token;
    expect((await request(app).get("/api/contacts").set(as(t))).status).toBe(200);
    expect((await request(app).patch(`/api/users/${victim.id}`).set(as(tAdmin)).send({ isActive: false })).status).toBe(200);
    expect((await request(app).get("/api/contacts").set(as(t))).status).toBe(401);
    expect((await request(app).patch(`/api/users/${admin.id}`).set(as(tAdmin)).send({ isActive: false })).status).toBe(400);
  });

  it("kanban stage change works for the owner and is blocked for others", async () => {
    const d = await request(app).post("/api/deals").set(as(tA)).send({ company: "Acme", budgetCents: 5000, probability: 40 });
    expect(d.status).toBe(201);
    expect((await request(app).patch(`/api/deals/${d.body.id}/stage`).set(as(tA)).send({ stage: "proposal" })).body.stage).toBe("proposal");
    expect((await request(app).patch(`/api/deals/${d.body.id}/stage`).set(as(tB)).send({ stage: "won" })).status).toBe(404);
    expect((await request(app).patch(`/api/deals/${d.body.id}/stage`).set(as(tA)).send({ stage: "hacked" })).status).toBe(400);
  });
});

describe("frontend-facing list shapes", () => {
  it("returns names/stage needed by the UI without leaking other fields", async () => {
    const c = await request(app).post("/api/contacts").set(as(tB)).send({ company: "Beta", name: "Bob", email: "bob@beta.test" });
    const d = await request(app).post("/api/deals").set(as(tB)).send({ company: "Beta", contactId: c.body.id, budgetCents: 1000, probability: 10, stage: "discovery" });
    expect(d.status).toBe(201);
    await request(app).post("/api/activities").set(as(tB)).send({ type: "note", title: "hello", contactId: c.body.id });
    const deals = (await request(app).get("/api/deals").set(as(tB))).body.data;
    expect(deals[0]).toMatchObject({ contactName: "Bob", ownerName: "b" });
    expect(JSON.stringify(deals)).not.toMatch(/passwordHash|password_hash|@o1.test/);
    const list = (await request(app).get("/api/contacts").set(as(tB))).body.data;
    expect(list[0].latestStage).toBe("discovery");
    const acts = (await request(app).get("/api/activities").set(as(tB))).body.data;
    expect(acts[0].contactName).toBe("Bob");
    // rep A still sees none of B's data through the joined endpoints
    expect((await request(app).get("/api/deals").set(as(tA))).body.data.some((x: { company: string }) => x.company === "Beta")).toBe(false);
    expect((await request(app).get("/api/activities").set(as(tA))).body.data.some((x: { title: string }) => x.title === "hello")).toBe(false);
  });
});

describe("injection, validation and hardening", () => {
  it("treats SQL injection payloads as plain data", async () => {
    for (const q of ["' OR 1=1 --", "'; DROP TABLE contacts; --", "%", "_"]) {
      const r = await request(app).get("/api/contacts").query({ q }).set(as(tB));
      expect(r.status).toBe(200); expect(r.body.total).toBe(0);
    }
    expect((await request(app).get("/api/contacts/1 OR 1=1").set(as(tA))).status).toBe(400);
    expect((await request(app).get("/api/contacts").set(as(tA))).body.total).toBe(1); // table still intact
  });

  it("validates input and caps page size", async () => {
    expect((await request(app).post("/api/contacts").set(as(tA)).send({ company: "", name: "A", email: "not-an-email" })).status).toBe(400);
    expect((await request(app).post("/api/deals").set(as(tA)).send({ company: "A", budgetCents: -5, probability: 500 })).status).toBe(400);
    expect((await request(app).get("/api/contacts").query({ limit: 100000 }).set(as(tA))).status).toBe(400);
    expect((await request(app).post("/api/auth/login").send({ email: { $ne: null }, password: { $ne: null } })).status).toBe(400); // NoSQL-style payload
  });

  it("sends security headers, hides the framework and does not leak errors", async () => {
    const r = await request(app).get("/api/health");
    expect(r.headers["x-powered-by"]).toBeUndefined();
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["strict-transport-security"]).toBeDefined();
    expect(r.headers["cache-control"]).toBe("no-store");
    const bad = await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad json");
    expect(bad.status).toBe(400); expect(JSON.stringify(bad.body)).not.toMatch(/at |node_modules|SyntaxError/);
    expect((await request(app).get("/nope")).status).toBe(404);
  });

  it("rejects oversized bodies", async () => {
    const r = await request(app).post("/api/contacts").set(as(tA)).send({ company: "x".repeat(200_000), name: "a", email: "a@a.test" });
    expect(r.status).toBe(413);
  });

  it("does not echo CORS access to unknown origins", async () => {
    const bad = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
    const good = await request(app).get("/api/health").set("Origin", ORIGIN);
    expect(good.headers["access-control-allow-origin"]).toBe(ORIGIN);
  });

  it("writes an audit trail", async () => {
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.orgId, org1));
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["login_success", "login_failed", "contact_created", "refresh_reuse_detected", "password_changed", "user_updated"]) expect(actions.has(a)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(PW);
  });
});
