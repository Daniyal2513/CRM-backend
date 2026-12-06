# Divout CRM - Secure Backend

Express 5 + TypeScript + PostgreSQL (Drizzle ORM). Built for your Vite/React CRM frontend (contacts, kanban deals, activity, dashboard, users).

## Quick start
```bash
npm install
cp .env.example .env          # fill DATABASE_URL, JWT_SECRET, CORS_ORIGINS
npm run db:migrate            # create tables
ADMIN_EMAIL=you@divout.io ADMIN_PASSWORD='at-least-12-chars-long' npm run seed:admin
npm run dev                   # http://localhost:4000
npm test                      # needs a Postgres test DB, see tests/global-setup.ts
```
`npm test` WIPES the schema of the test database (crm_test). Never point it at real data.

## API
| Route | Who |
|---|---|
| `POST /api/auth/login` `/refresh` `/logout`, `GET /me`, `POST /change-password` | public / logged in |
| `GET/POST/PATCH /api/users`, `POST /api/users/:id/reset-password` | admin |
| `/api/contacts` (`?q=&page=&limit=`), `/api/deals`, `PATCH /api/deals/:id/stage`, `/api/activities`, `GET /api/dashboard/summary` | sales: own rows only; manager/admin: whole org; delete: manager/admin |

Money is stored as integer cents (`budgetCents`). The frontend's "$48K" strings must be converted.

## Connecting the frontend (important for security)
The updated frontend (crm-frontend.zip) already does all of this. In development it proxies `/api` to `http://localhost:4000` (see `vite.config.ts`, override with `API_PROXY_TARGET`), so set `CORS_ORIGINS=http://localhost:8443` here. For production see the deployment notes (Vercel rewrite keeps everything same-origin).

The rules it follows, if you ever write another client:
1. Login: `fetch(API + "/api/auth/login", { method: "POST", credentials: "include", headers: {"Content-Type": "application/json"}, body })`. Keep `accessToken` in a JS variable (memory), never localStorage.
2. Send `Authorization: Bearer <accessToken>` on every call.
3. On a 401, call `POST /api/auth/refresh` (with `credentials: "include"`) once and retry; otherwise go to login. Call refresh on page load to restore the session.
4. Never use `dangerouslySetInnerHTML` with API data.
5. Frontend and API on different sites (e.g. vercel.app and onrender.com)? Set `COOKIE_SAMESITE=none` and use HTTPS. Same site (app.divout.io + api.divout.io): keep `strict`.

## What is protected
- Passwords: Argon2id, min 12 chars, dummy-hash verification for unknown emails, identical error for every login failure, per-account lockout (5 fails / 15 min) and per-IP rate limit.
- Sessions: 15-min JWT (HS256 pinned, iss/aud checked) + rotating refresh token in an httpOnly cookie, stored only as SHA-256. Replaying an old refresh token revokes the whole session family. The user is re-read from the DB on every request, so deactivation, role change and password change apply instantly.
- Authorization: every query is scoped by `orgId` (tenant isolation) and, for sales, by owner. Other people's records return 404. Referenced owners/contacts must belong to your org and scope.
- Input: strict Zod schemas on every body/query/param (unknown fields rejected, so no mass assignment), UUID params, capped page size, 100 KB body limit, LIKE wildcards escaped, parameterized SQL only.
- HTTP: Helmet, exact-origin CORS allow-list, Origin check on cookie endpoints (CSRF), `no-store`, no stack traces in responses.
- Ops: env validated at boot (refuses weak/missing secrets), audit log for logins, writes, role/password changes. No public sign-up route; admins create users.

## Before going live (code cannot do these for you)
- HTTPS only, `NODE_ENV=production`, `TRUST_PROXY=1` behind Render/Railway/Vercel.
- Strong random `JWT_SECRET` kept only in the host's secret manager.
- Postgres: TLS (`DATABASE_SSL=true`), least-privilege DB user, automated backups.
- Run `npm audit` and update dependencies monthly; keep secrets out of Git.
- Get an independent penetration test before storing real client data.

## Not built yet
- TOTP two-factor (the Settings toggle in the frontend is UI-only today)
- Password reset by email, billing
- Automation / n8n webhooks, lead webhook (`POST /api/leads` needs its own API-key + signature auth), analytics and commission reports

## Deploying the backend on Vercel (no card needed)
Not tested on a real Vercel deployment from here, so verify each step.
1. Push this repo to GitHub, then Vercel -> Add New Project -> import it. Framework preset: Express. `npm run build` type-checks and bundles the API into one self-contained file, `dist/app.cjs`; the root `app.cjs` is the entry point Vercel detects (it imports express and exports the bundled app). Leave Vercel's Build Command / Output Directory overrides empty.
2. Environment variables (Project Settings -> Environment Variables):
   `NODE_ENV=production`, `DATABASE_URL` (Supabase **Session pooler**, port 5432), `DATABASE_SSL=true` (+ `DATABASE_CA_CERT` if the TLS error appears),
   `JWT_SECRET` (new random), `CORS_ORIGINS=https://<your-frontend>.vercel.app`, `COOKIE_SAMESITE=strict`, `TRUST_PROXY=2`.
3. Run `npm run db:migrate` once from your computer (it creates the new `rate_limits` table with row level security on).
4. Frontend `vercel.json` rewrite points `/api/*` to this project's URL, so the browser stays on one origin.
5. After the first login, check Supabase -> `audit_logs.ip`: it must be your real IP. If it is a Vercel address, change `TRUST_PROXY` (1, 2 or 3) until it is.
6. Vercel's free Hobby plan is for personal, non-commercial use. Read Vercel's terms before hosting client work on it.
