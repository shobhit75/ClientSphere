import { app } from "./app";
import { env } from "./config/env";
import { pool } from "./db/pool";
import { runAutomationWorkerBatch } from "./services/automations";
import { runIntegrationWorkerBatch } from "./services/integrations";

const server = app.listen(env.PORT, () => console.log("ClientSphere API listening on port " + env.PORT));

let automationWorkerRunning = false;
const automationWorker = setInterval(() => {
  if (automationWorkerRunning) return;
  automationWorkerRunning = true;
  void runAutomationWorkerBatch(10)
    .catch((error: unknown) => console.error("Automation worker batch failed", error))
    .finally(() => { automationWorkerRunning = false; });
}, 2000);
automationWorker.unref();

let integrationWorkerRunning = false;
const integrationWorker = setInterval(() => {
  if (integrationWorkerRunning) return;
  integrationWorkerRunning = true;
  void runIntegrationWorkerBatch(10)
    .catch((error: unknown) => console.error("Integration worker batch failed", error))
    .finally(() => { integrationWorkerRunning = false; });
}, 2000);
integrationWorker.unref();

async function shutdown(signal: string): Promise<void> {
  console.log("Received " + signal + "; shutting down.");
  clearInterval(automationWorker);
  clearInterval(integrationWorker);
  server.close(async () => { await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
