import { createHash, randomBytes } from "node:crypto";
import { argon2id, argon2Verify } from "hash-wasm";

// Argon2id with OWASP-recommended minimum parameters (19 MiB, 2 passes, 1 lane).
// hash-wasm is pure WASM (no native addon), so it bundles and runs on serverless hosts.
// Output is the standard PHC string, interchangeable with other Argon2 implementations.
export const hashPassword = (pw: string) =>
  argon2id({ password: pw, salt: randomBytes(16), parallelism: 1, iterations: 2, memorySize: 19456, hashLength: 32, outputType: "encoded" });

export async function verifyPassword(stored: string, pw: string): Promise<boolean> {
  try {
    return await argon2Verify({ password: pw, hash: stored });
  } catch {
    return false;
  }
}

// Verified against when the email doesn't exist, so response time doesn't reveal valid emails.
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(16).toString("hex")));

export const randomToken = () => randomBytes(32).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
