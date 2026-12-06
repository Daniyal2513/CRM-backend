import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import { errorHandler, notFound } from "./middleware/error.js";
import { activitiesRouter } from "./routes/activities.js";
import { authRouter } from "./routes/auth.js";
import { contactsRouter } from "./routes/contacts.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { dealsRouter } from "./routes/deals.js";
import { usersRouter } from "./routes/users.js";

export function createApp(opts: { loginRateLimit?: number } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);

  app.use(helmet());
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || config.CORS_ORIGINS.includes(origin)),
    credentials: true, methods: ["GET", "POST", "PATCH", "DELETE"], allowedHeaders: ["Content-Type", "Authorization"], maxAge: 600,
  }));
  app.use("/api", rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "rate_limited" } }));
  app.use("/api", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => { res.json({ ok: true }); });
  app.use("/api/auth", authRouter({ loginRateLimit: opts.loginRateLimit ?? 10 }));
  app.use("/api/users", usersRouter);
  app.use("/api/contacts", contactsRouter);
  app.use("/api/deals", dealsRouter);
  app.use("/api/activities", activitiesRouter);
  app.use("/api/dashboard", dashboardRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
