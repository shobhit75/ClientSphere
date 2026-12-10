import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles } from "../middleware/auth";

export const pipelinesRouter = Router();
pipelinesRouter.use(requireAuth);

const pipelineCreate = z.object({
  name: z.string().trim().min(1).max(120),
  isDefault: z.boolean().optional().default(false),
}).strict();

const pipelinePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "Provide at least one pipeline field to update.",
}).refine((value) => !(value.isDefault === true && value.isActive === false), {
  message: "An inactive pipeline cannot be the default pipeline.",
});

const stageCreate = z.object({
  name: z.string().trim().min(1).max(100),
  position: z.number().int().min(0).max(10000),
  probability: z.number().min(0).max(100).optional().default(0),
  isClosedWon: z.boolean().optional().default(false),
  isClosedLost: z.boolean().optional().default(false),
}).strict().refine((value) => !(value.isClosedWon && value.isClosedLost), {
  message: "A stage cannot be both closed-won and closed-lost.",
});

const stagePatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  position: z.number().int().min(0).max(10000).optional(),
  probability: z.number().min(0).max(100).optional(),
  isClosedWon: z.boolean().optional(),
  isClosedLost: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "Provide at least one stage field to update.",
}).refine((value) => !(value.isClosedWon === true && value.isClosedLost === true), {
  message: "A stage cannot be both closed-won and closed-lost.",
});

const uuidSchema = z.string().uuid();
const managerOnly = requireRoles("crm_admin", "sales_manager");

function isUuid(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

function validationError(response: Parameters<Parameters<typeof pipelinesRouter.get>[1]>[1], message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

pipelinesRouter.get("/", async (request, response, next) => {
  try {
    const result = await pool.query(
      `SELECT p.id, p.name, p.is_default, p.is_active, p.created_at,
        (SELECT count(*)::int FROM pipeline_stages s
          WHERE s.organization_id = p.organization_id AND s.pipeline_id = p.id) AS stage_count,
        (SELECT count(*)::int FROM opportunities o
          WHERE o.organization_id = p.organization_id AND o.pipeline_id = p.id) AS opportunity_count
       FROM pipelines p
       WHERE p.organization_id = $1
       ORDER BY p.is_default DESC, p.name ASC, p.created_at ASC`,
      [request.auth!.organizationId]
    );
    response.json({ data: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      isDefault: row.is_default,
      isActive: row.is_active,
      stageCount: row.stage_count,
      opportunityCount: row.opportunity_count,
      createdAt: row.created_at,
    })) });
  } catch (error) { next(error); }
});

pipelinesRouter.post("/", managerOnly, async (request, response, next) => {
  const parsed = pipelineCreate.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Check the pipeline name and default flag.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const organizationId = request.auth!.organizationId;
    const currentDefault = await client.query(
      "SELECT id FROM pipelines WHERE organization_id = $1 AND is_default = TRUE FOR UPDATE",
      [organizationId]
    );
    const makeDefault = parsed.data.isDefault || currentDefault.rowCount === 0;

    if (makeDefault) {
      await client.query(
        "UPDATE pipelines SET is_default = FALSE WHERE organization_id = $1 AND is_default = TRUE",
        [organizationId]
      );
    }

    const created = await client.query(
      "INSERT INTO pipelines(organization_id, name, is_default) VALUES ($1,$2,$3) RETURNING id, name, is_default, is_active, created_at",
      [organizationId, parsed.data.name, makeDefault]
    );
    const row = created.rows[0];
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'pipeline',$3,'pipeline.created',$4::jsonb)",
      [organizationId, request.auth!.userId, row.id, JSON.stringify({ name: row.name, isDefault: row.is_default })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: {
      id: row.id, name: row.name, isDefault: row.is_default, isActive: row.is_active,
      stageCount: 0, opportunityCount: 0, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DEFAULT_PIPELINE_CONFLICT", message: "The organization already has a default pipeline. Retry the request." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

pipelinesRouter.get("/:pipelineId", async (request, response, next) => {
  if (!isUuid(request.params.pipelineId)) {
    validationError(response, "Provide a valid pipeline ID.");
    return;
  }
  try {
    const result = await pool.query(
      `SELECT p.id, p.name, p.is_default, p.is_active, p.created_at,
        (SELECT count(*)::int FROM opportunities o
          WHERE o.organization_id = p.organization_id AND o.pipeline_id = p.id) AS opportunity_count
       FROM pipelines p
       WHERE p.id = $1 AND p.organization_id = $2`,
      [request.params.pipelineId, request.auth!.organizationId]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline was not found." } });
      return;
    }
    const row = result.rows[0];
    const stages = await pool.query(
      `SELECT id, name, position, probability, is_closed_won, is_closed_lost, is_active, created_at
       FROM pipeline_stages
       WHERE organization_id = $1 AND pipeline_id = $2
       ORDER BY position ASC, created_at ASC`,
      [request.auth!.organizationId, request.params.pipelineId]
    );
    response.json({ data: {
      id: row.id, name: row.name, isDefault: row.is_default, isActive: row.is_active,
      opportunityCount: row.opportunity_count, createdAt: row.created_at,
      stages: stages.rows.map((stage) => ({
        id: stage.id, name: stage.name, position: stage.position, probability: Number(stage.probability),
        isClosedWon: stage.is_closed_won, isClosedLost: stage.is_closed_lost,
        isActive: stage.is_active, createdAt: stage.created_at,
      })),
    } });
  } catch (error) { next(error); }
});

pipelinesRouter.patch("/:pipelineId", managerOnly, async (request, response, next) => {
  if (!isUuid(request.params.pipelineId)) {
    validationError(response, "Provide a valid pipeline ID.");
    return;
  }
  const parsed = pipelinePatch.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide valid pipeline fields and do not leave the update empty.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const organizationId = request.auth!.organizationId;
    const existing = await client.query(
      "SELECT id, is_default, is_active FROM pipelines WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.pipelineId, organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline was not found." } });
      return;
    }

    const current = existing.rows[0];
    const nextActive = parsed.data.isActive ?? current.is_active;
    const nextDefault = nextActive ? (parsed.data.isDefault ?? current.is_default) : false;

    if (current.is_active && !nextActive) {
      const usage = await client.query(
        "SELECT 1 FROM opportunities WHERE organization_id = $1 AND pipeline_id = $2 LIMIT 1",
        [organizationId, current.id]
      );
      if (usage.rowCount) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: { code: "PIPELINE_IN_USE", message: "A pipeline with opportunities cannot be deactivated." } });
        return;
      }
    }

    if (nextDefault) {
      await client.query(
        "UPDATE pipelines SET is_default = FALSE WHERE organization_id = $1 AND is_default = TRUE AND id <> $2",
        [organizationId, current.id]
      );
    }

    const updated = await client.query(
      "UPDATE pipelines SET name = COALESCE($3,name), is_default = $4, is_active = $5 WHERE id = $1 AND organization_id = $2 RETURNING id, name, is_default, is_active, created_at",
      [current.id, organizationId, parsed.data.name ?? null, nextDefault, nextActive]
    );
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'pipeline',$3,'pipeline.updated',$4::jsonb)",
      [organizationId, request.auth!.userId, current.id, JSON.stringify({ fields: Object.keys(parsed.data) })]
    );
    await client.query("COMMIT");
    const row = updated.rows[0];
    response.json({ data: {
      id: row.id, name: row.name, isDefault: row.is_default, isActive: row.is_active,
      createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DEFAULT_PIPELINE_CONFLICT", message: "The organization already has a default pipeline." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

pipelinesRouter.get("/:pipelineId/stages", async (request, response, next) => {
  if (!isUuid(request.params.pipelineId)) {
    validationError(response, "Provide a valid pipeline ID.");
    return;
  }
  try {
    const pipeline = await pool.query(
      "SELECT id FROM pipelines WHERE id = $1 AND organization_id = $2",
      [request.params.pipelineId, request.auth!.organizationId]
    );
    if (!pipeline.rowCount) {
      response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline was not found." } });
      return;
    }
    const result = await pool.query(
      `SELECT id, name, position, probability, is_closed_won, is_closed_lost, is_active, created_at
       FROM pipeline_stages
       WHERE organization_id = $1 AND pipeline_id = $2
       ORDER BY position ASC, created_at ASC`,
      [request.auth!.organizationId, request.params.pipelineId]
    );
    response.json({ data: result.rows.map((row) => ({
      id: row.id, name: row.name, position: row.position, probability: Number(row.probability),
      isClosedWon: row.is_closed_won, isClosedLost: row.is_closed_lost,
      isActive: row.is_active, createdAt: row.created_at,
    })) });
  } catch (error) { next(error); }
});

pipelinesRouter.post("/:pipelineId/stages", managerOnly, async (request, response, next) => {
  if (!isUuid(request.params.pipelineId)) {
    validationError(response, "Provide a valid pipeline ID.");
    return;
  }
  const parsed = stageCreate.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Check the stage name, position, probability and closed-state flags.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const organizationId = request.auth!.organizationId;
    const pipeline = await client.query(
      "SELECT id, is_active FROM pipelines WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.pipelineId, organizationId]
    );
    if (!pipeline.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline was not found." } });
      return;
    }
    if (!pipeline.rows[0].is_active) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "PIPELINE_INACTIVE", message: "Stages cannot be added to an inactive pipeline." } });
      return;
    }

    const value = parsed.data;
    const created = await client.query(
      `INSERT INTO pipeline_stages(organization_id, pipeline_id, name, position, probability, is_closed_won, is_closed_lost)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, name, position, probability, is_closed_won, is_closed_lost, is_active, created_at`,
      [organizationId, request.params.pipelineId, value.name, value.position, value.probability, value.isClosedWon, value.isClosedLost]
    );
    const row = created.rows[0];
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'pipeline_stage',$3,'pipeline_stage.created',$4::jsonb)",
      [organizationId, request.auth!.userId, row.id, JSON.stringify({ pipelineId: request.params.pipelineId, name: row.name, position: row.position })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: {
      id: row.id, name: row.name, position: row.position, probability: Number(row.probability),
      isClosedWon: row.is_closed_won, isClosedLost: row.is_closed_lost,
      isActive: row.is_active, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "STAGE_POSITION_CONFLICT", message: "A stage already uses that position in this pipeline." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

pipelinesRouter.patch("/:pipelineId/stages/:stageId", managerOnly, async (request, response, next) => {
  if (!isUuid(request.params.pipelineId) || !isUuid(request.params.stageId)) {
    validationError(response, "Provide valid pipeline and stage IDs.");
    return;
  }
  const parsed = stagePatch.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide valid stage fields and do not set both closed-state flags to true.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const organizationId = request.auth!.organizationId;
    const existing = await client.query(
      `SELECT s.id, s.is_closed_won, s.is_closed_lost, s.is_active, p.is_active AS pipeline_is_active
       FROM pipeline_stages s
       JOIN pipelines p ON p.id = s.pipeline_id AND p.organization_id = s.organization_id
       WHERE s.id = $1 AND s.pipeline_id = $2 AND s.organization_id = $3
       FOR UPDATE OF s`,
      [request.params.stageId, request.params.pipelineId, organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "STAGE_NOT_FOUND", message: "Stage was not found in this pipeline." } });
      return;
    }
    const current = existing.rows[0];
    const value = parsed.data;
    const nextActive = value.isActive ?? current.is_active;
    const nextWon = value.isClosedWon ?? current.is_closed_won;
    const nextLost = value.isClosedLost ?? current.is_closed_lost;

    if (value.isActive === true && !current.pipeline_is_active) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "PIPELINE_INACTIVE", message: "A stage cannot be activated while its pipeline is inactive." } });
      return;
    }
    if (current.is_active && !nextActive) {
      const usage = await client.query(
        "SELECT 1 FROM opportunities WHERE organization_id = $1 AND pipeline_id = $2 AND stage_id = $3 LIMIT 1",
        [organizationId, request.params.pipelineId, request.params.stageId]
      );
      if (usage.rowCount) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: { code: "STAGE_IN_USE", message: "A stage with opportunities cannot be deactivated." } });
        return;
      }
    }

    // Moving a stage to closed-won or closed-lost clears the opposite flag.
    const closedWon = value.isClosedWon === true && value.isClosedLost === undefined ? true : nextWon;
    const closedLost = value.isClosedLost === true && value.isClosedWon === undefined ? true : nextLost;
    const safeClosedWon = value.isClosedWon === true && value.isClosedLost === undefined ? true : closedWon;
    const safeClosedLost = value.isClosedLost === true && value.isClosedWon === undefined ? true : closedLost;

    const updated = await client.query(
      `UPDATE pipeline_stages
       SET name = COALESCE($4,name),
           position = COALESCE($5,position),
           probability = COALESCE($6,probability),
           is_closed_won = $7,
           is_closed_lost = $8,
           is_active = $9
       WHERE id = $1 AND pipeline_id = $2 AND organization_id = $3
       RETURNING id, name, position, probability, is_closed_won, is_closed_lost, is_active, created_at`,
      [
        request.params.stageId, request.params.pipelineId, organizationId,
        value.name ?? null, value.position ?? null, value.probability ?? null,
        safeClosedWon, safeClosedLost, nextActive,
      ]
    );
    await client.query(
      "INSERT INTO audit_events(organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'pipeline_stage',$3,'pipeline_stage.updated',$4::jsonb)",
      [organizationId, request.auth!.userId, request.params.stageId, JSON.stringify({ pipelineId: request.params.pipelineId, fields: Object.keys(value) })]
    );
    await client.query("COMMIT");
    const row = updated.rows[0];
    response.json({ data: {
      id: row.id, name: row.name, position: row.position, probability: Number(row.probability),
      isClosedWon: row.is_closed_won, isClosedLost: row.is_closed_lost,
      isActive: row.is_active, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    const code = (error as { code?: string }).code;
    if (code === "23505") {
      response.status(409).json({ error: { code: "STAGE_POSITION_CONFLICT", message: "A stage already uses that position in this pipeline." } });
      return;
    }
    if (code === "23514") {
      response.status(400).json({ error: { code: "INVALID_STAGE_STATE", message: "The stage closed-state combination is invalid." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});
