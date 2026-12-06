import jwt from "jsonwebtoken";
import { config } from "../config.js";

const ISSUER = "divout-crm";
const AUDIENCE = "divout-crm-api";

export interface AccessClaims { sub: string; tv: number }

export const signAccessToken = (userId: string, tokenVersion: number) =>
  jwt.sign({ tv: tokenVersion }, config.JWT_SECRET, {
    algorithm: "HS256", subject: userId, issuer: ISSUER, audience: AUDIENCE,
    expiresIn: config.ACCESS_TOKEN_TTL_MIN * 60,
  });

export function verifyAccessToken(token: string): AccessClaims {
  // Algorithm is pinned: "none" and algorithm-confusion tokens are rejected.
  const p = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"], issuer: ISSUER, audience: AUDIENCE });
  if (typeof p === "string" || typeof p.sub !== "string" || typeof p["tv"] !== "number") throw new Error("bad claims");
  return { sub: p.sub, tv: p["tv"] as number };
}
