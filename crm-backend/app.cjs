// Vercel entry point.
// Vercel looks for a root file that imports "express" and exports the app. The API itself is pre-bundled
// into dist/app.cjs by `npm run build` (one self-contained CommonJS file, so ESM/CJS settings can't break it).
require("express");
module.exports = require("./dist/app.cjs");
