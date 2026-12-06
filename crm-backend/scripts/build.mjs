// Bundles the API into ONE self-contained CommonJS file (dist/app.js) that default-exports the Express app.
// Serverless hosts (Vercel) run it without node_modules and without ESM/CJS surprises.
import { build } from "esbuild";
import { rm, writeFile } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: ["src/app.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: "dist/app.js",
  external: ["pg-native"], // optional native pg driver, never used
  footer: { js: "module.exports = module.exports.default;\nmodule.exports.default = module.exports;" },
  logLevel: "info",
});
await writeFile("dist/package.json", JSON.stringify({ type: "commonjs" }));
