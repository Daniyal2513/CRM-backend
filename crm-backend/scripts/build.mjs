// Bundles the API into ONE self-contained CommonJS file (dist/app.cjs) that default-exports the Express app.
// Serverless hosts (Vercel) run it without node_modules and without ESM/CJS surprises.
import { build } from "esbuild";
import { rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/app.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: "dist/app.cjs",
  external: ["pg-native"], // optional native pg driver, never used
  footer: { js: "module.exports = module.exports.default;\nmodule.exports.default = module.exports;" },
  logLevel: "info",
});
