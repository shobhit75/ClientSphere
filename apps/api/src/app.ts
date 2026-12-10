import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { ZodError } from "zod";
import { env } from "./config/env";
import { pool } from "./db/pool";
import { authRouter } from "./routes/auth";
import { leadsRouter } from "./routes/leads";
import { leadScoringRouter } from "./routes/lead-scoring";
import { companiesRouter } from "./routes/companies";
import { contactsRouter } from "./routes/contacts";
import { pipelinesRouter } from "./routes/pipelines";
import { opportunitiesRouter } from "./routes/opportunities";
import { opportunityActivitiesRouter } from "./routes/opportunity-activities";
import { contactActivitiesRouter, entityActivityUpdatesRouter, leadActivitiesRouter } from "./routes/entity-activities";
import { leadImportsRouter } from "./routes/lead-imports";
import { reportsRouter } from "./routes/reports";
import { automationsRouter } from "./routes/automations";
import { integrationInboundRouter, integrationsRouter } from "./routes/integrations";

export const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
app.use(express.json({
  limit: "1mb",
  verify: (request, _response, buffer) => {
    (request as import("express").Request).rawBody = Buffer.from(buffer);
  },
}));
app.use(pinoHttp({ redact: ["req.headers.authorization", "req.headers.cookie", "req.headers.x-integration-key", "req.headers.x-webhook-signature"] }));

app.get("/health/live", (_request, response) => response.json({ status: "ok" }));
app.get("/health/ready", async (_request, response) => {
  try {
    await pool.query("SELECT 1");
    response.json({ status: "ready", dependencies: { postgres: "connected" } });
  } catch {
    response.status(503).json({ status: "not_ready", dependencies: { postgres: "unavailable" } });
  }
});
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/leads", leadScoringRouter);
app.use("/api/v1/leads", leadsRouter);
app.use("/api/v1/leads", leadActivitiesRouter);
app.use("/api/v1/companies", companiesRouter);
app.use("/api/v1/contacts", contactsRouter);
app.use("/api/v1/contacts", contactActivitiesRouter);
app.use("/api/v1/pipelines", pipelinesRouter);
app.use("/api/v1/opportunities", opportunitiesRouter);
app.use("/api/v1/opportunities", opportunityActivitiesRouter);
app.use("/api/v1/activities", entityActivityUpdatesRouter);
app.use("/api/v1/lead-imports", leadImportsRouter);
app.use("/api/v1/reports", reportsRouter);
app.use("/api/v1/automations", automationsRouter);
app.use("/api/v1/integrations", integrationInboundRouter);
app.use("/api/v1/integrations", integrationsRouter);
app.use((_request, response) => response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } }));

const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if ((error as { type?: string }).type === "entity.too.large") {
    response.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "The request body exceeds the configured 1 MiB limit." } });
    return;
  }
  if (error instanceof ZodError) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "The request did not pass validation." } });
    return;
  }
  console.error("Unhandled API error", error);
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected server error occurred." } });
};
app.use(errorHandler);
