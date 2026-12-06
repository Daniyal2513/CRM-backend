import { createApp } from "./create-app.js";
import { config } from "./config.js";
import { pool } from "./db/index.js";

const server = createApp().listen(config.PORT, () => console.log(`CRM API listening on :${config.PORT} (${config.NODE_ENV})`));

const shutdown = () => server.close(async () => { await pool.end(); process.exit(0); });
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
process.on("unhandledRejection", (e) => console.error("unhandledRejection", e));
