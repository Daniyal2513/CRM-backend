import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  // PEM text of the database CA (Supabase: Project Settings -> Database -> SSL certificate). "\n" sequences are accepted.
  DATABASE_CA_CERT: z.string().optional(),
  // Serverless platforms: keep this small (default 2 on Vercel, 10 elsewhere).
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .refine((l) => l.length > 0 && l.every((o) => o !== "*" && /^https?:\/\//.test(o)), "CORS_ORIGINS must be exact http(s) origins, no wildcards"),
  COOKIE_SAMESITE: z.enum(["strict", "lax", "none"]).default("strict"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const i of parsed.error.issues) console.error(` - ${i.path.join(".")}: ${i.message}`);
  process.exit(1);
}
export const config = parsed.data;
export const isProd = config.NODE_ENV === "production";
