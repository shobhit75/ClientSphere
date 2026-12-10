import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles } from "../middleware/auth";
import { actionSchema, automationDefinitionSchema, conditionSchema } from "../services/automations";

export const automationsRouter = Router();
automationsRouter.use(requireAuth, requireRoles("crm_admin", "sales_manager"));

const uuid = z.string().uuid();
const updateSchema = z.object({
  expectedVersion: z.number().int().positive(),
  name: z.string().trim().min(2).max(120).optional(),
  conditions: z.array(conditionSchema).max(8).optional(),
  action: actionSchema.optional(),
  delaySeconds: z.number().int().min(0).max(86400).optional(),
  isEnabled: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== "expectedVersion"), {
  message: "Provide at least one automation field to update.",
});

function automationDto(row: Record<string, any>) {
  return {
    id: row.id, name: row.name, triggerType: row.trigger_type,
    conditions: row.conditions,
    action: { type: row.action_type, ...(row.action_config as Record<string, unknown>) },
    delaySeconds: row.delay_seconds, isEnabled: row.is_enabled,
    version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

automationsRouter.get("/", async (request, response, next) => {
  try {
    const rows = await pool.query(
      "SELECT * FROM crm_automations WHERE organization_id=$1 ORDER BY created_at DESC,id DESC",
      [request.auth!.organizationId],
    );
    response.json({ data: rows.rows.map(automationDto) });
  } catch (error) { next(error); }
});

automationsRouter.post("/", async (request, response, next) => {
  const parsed = automationDefinitionSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Check the automation name, trigger, conditions, action and delay.");
    return;
  }
  const value = parsed.data;
  const { type, ...actionConfig } = value.action;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const created = await client.query(
      "INSERT INTO crm_automations(organization_id,created_by_user_id,name,trigger_type,conditions,action_type,action_config,delay_seconds,is_enabled) " +
      "VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9) RETURNING *",
      [
        request.auth!.organizationId, request.auth!.userId, value.name, value.triggerType,
        JSON.stringify(value.conditions), type, JSON.stringify(actionConfig), value.delaySeconds, value.isEnabled,
      ],
    );
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
      "VALUES ($1,$2,'automation',$3,'automation.created',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, created.rows[0].id, JSON.stringify({
        triggerType: value.triggerType, actionType: type, delaySeconds: value.delaySeconds,
      })],
    );
    await client.query("COMMIT");
    response.status(201).json({ data: automationDto(created.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

automationsRouter.patch("/:automationId", async (request, response, next) => {
  if (!uuid.safeParse(request.params.automationId).success) {
    validationError(response, "Provide a valid automation ID.");
    return;
  }
  const parsed = updateSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide an expected version and valid automation fields.");
    return;
  }
  const value = parsed.data;
  const assignments: string[] = [];
  const parameters: unknown[] = [request.params.automationId, request.auth!.organizationId, value.expectedVersion];
  const add = (column: string, parameter: unknown, cast = "") => {
    parameters.push(parameter);
    assignments.push(column + "=$" + parameters.length + cast);
  };
  if (value.name !== undefined) add("name", value.name);
  if (value.conditions !== undefined) add("conditions", JSON.stringify(value.conditions), "::jsonb");
  if (value.action !== undefined) {
    const { type, ...actionConfig } = value.action;
    add("action_type", type);
    add("action_config", JSON.stringify(actionConfig), "::jsonb");
  }
  if (value.delaySeconds !== undefined) add("delay_seconds", value.delaySeconds);
  if (value.isEnabled !== undefined) add("is_enabled", value.isEnabled);
  assignments.push("version=version+1", "updated_at=now()");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE crm_automations SET " + assignments.join(",") +
      " WHERE id=$1 AND organization_id=$2 AND version=$3 RETURNING *",
      parameters,
    );
    if (!updated.rowCount) {
      const exists = await client.query(
        "SELECT version FROM crm_automations WHERE id=$1 AND organization_id=$2",
        [request.params.automationId, request.auth!.organizationId],
      );
      await client.query("ROLLBACK");
      if (!exists.rowCount) {
        response.status(404).json({ error: { code: "AUTOMATION_NOT_FOUND", message: "Automation was not found." } });
      } else {
        response.status(409).json({
          error: { code: "AUTOMATION_VERSION_CONFLICT", message: "This automation changed. Reload it before saving." },
          currentVersion: exists.rows[0].version,
        });
      }
      return;
    }
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
      "VALUES ($1,$2,'automation',$3,'automation.updated',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, request.params.automationId, JSON.stringify({
        fields: Object.keys(value).filter((key) => key !== "expectedVersion"), version: updated.rows[0].version,
      })],
    );
    await client.query("COMMIT");
    response.json({ data: automationDto(updated.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

automationsRouter.get("/executions", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const values: unknown[] = [request.auth!.organizationId];
    let filter = "";
    if (request.query.automationId !== undefined) {
      if (!uuid.safeParse(request.query.automationId).success) {
        validationError(response, "Provide a valid automation ID filter.");
        return;
      }
      values.push(request.query.automationId);
      filter = " AND x.automation_id=$2";
    }
    const count = await pool.query(
      "SELECT count(*)::int AS total FROM automation_executions x WHERE x.organization_id=$1" + filter,
      values,
    );
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      "SELECT x.id,x.automation_id,a.name AS automation_name,x.event_id,e.event_type,e.entity_id," +
      "x.status,x.attempt_count,x.max_attempts,x.run_after,x.last_error,x.result,x.created_at,x.started_at,x.finished_at " +
      "FROM automation_executions x " +
      "JOIN crm_automations a ON a.id=x.automation_id AND a.organization_id=x.organization_id " +
      "JOIN automation_events e ON e.id=x.event_id AND e.organization_id=x.organization_id " +
      "WHERE x.organization_id=$1" + filter +
      " ORDER BY x.created_at DESC,x.id DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values,
    );
    response.json({
      data: rows.rows.map((row) => ({
        id: row.id, automationId: row.automation_id, automationName: row.automation_name,
        eventId: row.event_id, eventType: row.event_type, leadId: row.entity_id,
        status: row.status, attemptCount: row.attempt_count, maxAttempts: row.max_attempts,
        runAfter: row.run_after, lastError: row.last_error, result: row.result,
        createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
      })),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});
