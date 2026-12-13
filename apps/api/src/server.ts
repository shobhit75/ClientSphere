import { app } from "./app";
import { env } from "./config/env";
import { pool } from "./db/pool";
import { startMailScheduler, stopMailScheduler } from "./mail/scheduler";
const server = app.listen(env.PORT, () => console.log("ClientSphere API listening on port " + env.PORT));
if (env.mailSchedulerEnabled) startMailScheduler();
async function shutdown(signal: string): Promise<void> {
  console.log("Received " + signal + "; shutting down.");
  stopMailScheduler();
  server.close(async () => { await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
