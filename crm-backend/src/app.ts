// Default-exported Express app. Vercel (zero-config) and other serverless hosts import this file.
// Local/long-running servers use src/server.ts, which calls listen().
import { createApp } from "./create-app.js";

const app = createApp();
export default app;
