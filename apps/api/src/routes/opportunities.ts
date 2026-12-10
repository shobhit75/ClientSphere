import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles, type AuthContext } from "../middleware/auth";

export const opportunitiesRouter = Router();
opportunitiesRouter.use(requireAuth);

const salesRoles = requireRoles("crm_admin", "sales_manager", "sales_rep");
const managerRoles = ["crm_admin", "sales_manager"] as const;
const uuid = z.string().uuid();

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Expected a real calendar date.");

const currencyCode = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/);
const money = z.number().finite().min(0).max(999999999999.99)
  .refine((value) => Math.round(value * 100) === value * 100, "Amount supports at most two decimal places.");

const opportunityCreate = z.object({
  name: z.string().trim().min(1).max(200),
  amount: money.optional().default(0),
  currency: currencyCode.optional().default("USD"),
  pipelineId: uuid,
  stageId: uuid,
  companyId: uuid.nullable().optional(),
  ownerUserId: uuid.optional(),
  expectedCloseDate: dateOnly.nullable().optional(),
}).strict();

const opportunityPatch = z.object({
  expectedVersion: z.number().int().positive(),
  name: z.string().trim().min(1).max(200).optional(),
  amount: money.optional(),
  currency: currencyCode.optional(),
  pipelineId: uuid.optional(),
  stageId: uuid.optional(),
  companyId: uuid.nullable().optional(),
  ownerUserId: uuid.optional(),
  expectedCloseDate: dateOnly.nullable().optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== "expectedVersion"), {
  message: "Provide at least one opportunity field to update.",
});

const teamMemberInput = z.object({
  userId: uuid,
  role: z.enum(["collaborator", "editor"]).optional().default("collaborator"),
}).strict();

function isUuid(value: string | string[] | undefined): value is string {
  return typeof value === "string" && uuid.safeParse(value).success;
}

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

function isManager(auth: AuthContext): boolean {
  return managerRoles.includes(auth.role as typeof managerRoles[number]);
}

function canManageTeam(auth: AuthContext, ownerUserId: string): boolean {
  return isManager(auth) || (auth.role === "sales_rep" && auth.userId === ownerUserId);
}

async function canEditOpportunity(
  opportunityId: string,
  organizationId: string,
  auth: AuthContext,
  ownerUserId: string,
): Promise<boolean> {
  if (isManager(auth)) return true;
  if (auth.role !== "sales_rep") return false;
  if (ownerUserId === auth.userId) return true;
  const membership = await pool.query(
    "SELECT 1 FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3 AND team_role = 'editor'",
    [organizationId, opportunityId, auth.userId],
  );
  return Boolean(membership.rowCount);
}

const opportunityColumns = `
  SELECT o.id, o.company_id, c.name AS company_name, o.name, o.amount, o.currency,
         o.pipeline_id, p.name AS pipeline_name, o.stage_id, s.name AS stage_name,
         s.probability AS stage_probability, s.is_closed_won, s.is_closed_lost,
         o.owner_user_id, owner.full_name AS owner_name, o.expected_close_date,
         o.version, o.created_at, o.updated_at
  FROM opportunities o
  JOIN pipelines p ON p.id = o.pipeline_id AND p.organization_id = o.organization_id
  JOIN pipeline_stages s ON s.id = o.stage_id AND s.pipeline_id = o.pipeline_id
                         AND s.organization_id = o.organization_id
  JOIN users owner ON owner.id = o.owner_user_id
  LEFT JOIN companies c ON c.id = o.company_id AND c.organization_id = o.organization_id
`;

opportunitiesRouter.get("/", salesRoles, async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const auth = request.auth!;
    const values: unknown[] = [auth.organizationId];
    const filters: string[] = [];

    if (auth.role === "sales_rep") {
      values.push(auth.userId);
      filters.push(`(o.owner_user_id = $2 OR EXISTS (
        SELECT 1 FROM opportunity_team_members tm
        WHERE tm.organization_id = o.organization_id
          AND tm.opportunity_id = o.id AND tm.user_id = $2
      ))`);
    }

    for (const [queryName, column] of [
      ["pipelineId", "o.pipeline_id"],
      ["stageId", "o.stage_id"],
      ["ownerUserId", "o.owner_user_id"],
    ] as const) {
      const raw = request.query[queryName];
      if (raw !== undefined) {
        if (typeof raw !== "string" || !uuid.safeParse(raw).success) {
          validationError(response, "Provide valid opportunity filter IDs.");
          return;
        }
        if (queryName === "ownerUserId" && auth.role === "sales_rep") {
          response.status(403).json({ error: { code: "FORBIDDEN", message: "Sales representatives cannot filter other owners." } });
          return;
        }
        values.push(raw);
        filters.push(column + " = $" + values.length);
      }
    }

    const search = typeof request.query.search === "string"
      ? request.query.search.trim().slice(0, 120)
      : "";
    if (search) {
      values.push("%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%");
      filters.push("(o.name ILIKE $" + values.length + " OR COALESCE(c.name, '') ILIKE $" + values.length + ")");
    }

    const where = " WHERE o.organization_id = $1" + (filters.length ? " AND " + filters.join(" AND ") : "");
    const count = await pool.query(
      "SELECT count(*)::int AS total FROM opportunities o LEFT JOIN companies c ON c.id = o.company_id AND c.organization_id = o.organization_id" + where,
      values,
    );

    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      opportunityColumns + where +
      " ORDER BY o.updated_at DESC, o.created_at DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values,
    );

    response.json({
      data: rows.rows.map((row) => ({
        id: row.id, name: row.name, amount: Number(row.amount), currency: row.currency,
        company: row.company_id ? { id: row.company_id, name: row.company_name } : null,
        pipeline: { id: row.pipeline_id, name: row.pipeline_name },
        stage: {
          id: row.stage_id, name: row.stage_name, probability: Number(row.stage_probability),
          isClosedWon: row.is_closed_won, isClosedLost: row.is_closed_lost,
        },
        owner: { id: row.owner_user_id, name: row.owner_name },
        expectedCloseDate: row.expected_close_date,
        version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
      })),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

opportunitiesRouter.post("/", salesRoles, async (request, response, next) => {
  const parsed = opportunityCreate.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Check the opportunity fields, pipeline and stage IDs.");
    return;
  }

  const auth = request.auth!;
  const value = parsed.data;
  const ownerUserId = value.ownerUserId ?? auth.userId;
  if (value.ownerUserId && value.ownerUserId !== auth.userId && !isManager(auth)) {
    response.status(403).json({ error: { code: "OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can assign another owner." } });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const owner = await client.query(
      `SELECT 1 FROM organization_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.user_id = $2
         AND m.is_active = TRUE AND u.is_active = TRUE`,
      [auth.organizationId, ownerUserId],
    );
    if (!owner.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "OWNER_NOT_FOUND", message: "The selected owner is not an active member of this organization." } });
      return;
    }

    const pipeline = await client.query(
      "SELECT id, is_active FROM pipelines WHERE organization_id = $1 AND id = $2 FOR SHARE",
      [auth.organizationId, value.pipelineId],
    );
    if (!pipeline.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "The selected pipeline was not found in this organization." } });
      return;
    }
    if (!pipeline.rows[0].is_active) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "PIPELINE_OR_STAGE_INACTIVE", message: "New opportunities require an active pipeline and stage." } });
      return;
    }

    const stage = await client.query(
      `SELECT id, pipeline_id, is_closed_won, is_closed_lost, is_active
       FROM pipeline_stages
       WHERE organization_id = $1 AND id = $2
       FOR SHARE`,
      [auth.organizationId, value.stageId],
    );
    if (!stage.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "STAGE_NOT_FOUND", message: "The selected stage was not found in this organization." } });
      return;
    }
    if (stage.rows[0].pipeline_id !== value.pipelineId) {
      await client.query("ROLLBACK");
      response.status(422).json({ error: { code: "STAGE_PIPELINE_MISMATCH", message: "The selected stage does not belong to the selected pipeline." } });
      return;
    }
    if (!stage.rows[0].is_active) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "PIPELINE_OR_STAGE_INACTIVE", message: "New opportunities require an active pipeline and stage." } });
      return;
    }
    if (stage.rows[0].is_closed_won || stage.rows[0].is_closed_lost) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "CLOSED_STAGE_NOT_ALLOWED", message: "Create an opportunity in an open stage, then close it through a stage transition." } });
      return;
    }

    if (value.companyId) {
      const company = await client.query(
        "SELECT 1 FROM companies WHERE organization_id = $1 AND id = $2",
        [auth.organizationId, value.companyId],
      );
      if (!company.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "The selected company was not found in this organization." } });
        return;
      }
    }

    const created = await client.query(
      `INSERT INTO opportunities(
         organization_id, company_id, name, amount, currency, pipeline_id,
         stage_id, owner_user_id, expected_close_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, company_id, name, amount, currency, pipeline_id, stage_id,
                 owner_user_id, expected_close_date, version, created_at, updated_at`,
      [
        auth.organizationId, value.companyId ?? null, value.name, value.amount, value.currency,
        value.pipelineId, value.stageId, ownerUserId, value.expectedCloseDate ?? null,
      ],
    );
    const row = created.rows[0];
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'opportunity',$3,'opportunity.created',$4::jsonb)",
      [auth.organizationId, auth.userId, row.id, JSON.stringify({
        name: row.name, ownerUserId, pipelineId: value.pipelineId, stageId: value.stageId,
      })],
    );
    await client.query("COMMIT");

    response.status(201).json({ data: {
      id: row.id, companyId: row.company_id, name: row.name, amount: Number(row.amount),
      currency: row.currency, pipelineId: row.pipeline_id, stageId: row.stage_id,
      ownerUserId: row.owner_user_id, expectedCloseDate: row.expected_close_date,
      version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    const code = (error as { code?: string }).code;
    if (code === "23503") {
      response.status(404).json({ error: { code: "RELATED_RECORD_NOT_FOUND", message: "A selected related record was not found in this organization." } });
      return;
    }
    if (code === "23514") {
      response.status(400).json({ error: { code: "INVALID_OPPORTUNITY", message: "The opportunity violates a database constraint." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

opportunitiesRouter.get("/:opportunityId", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  try {
    const result = await pool.query(
      opportunityColumns + " WHERE o.id = $1 AND o.organization_id = $2",
      [request.params.opportunityId, request.auth!.organizationId],
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    const row = result.rows[0];
    if (request.auth!.role === "sales_rep") {
      const access = await pool.query(
        "SELECT 1 FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
        [request.auth!.organizationId, row.id, request.auth!.userId],
      );
      if (row.owner_user_id !== request.auth!.userId && !access.rowCount) {
        response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
        return;
      }
    }
    const team = await pool.query(
      `SELECT tm.user_id, u.full_name, u.email, tm.team_role, tm.added_at
       FROM opportunity_team_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.organization_id = $1 AND tm.opportunity_id = $2
       ORDER BY u.full_name ASC`,
      [request.auth!.organizationId, row.id],
    );
    response.json({ data: {
      id: row.id, name: row.name, amount: Number(row.amount), currency: row.currency,
      company: row.company_id ? { id: row.company_id, name: row.company_name } : null,
      pipeline: { id: row.pipeline_id, name: row.pipeline_name },
      stage: {
        id: row.stage_id, name: row.stage_name, probability: Number(row.stage_probability),
        isClosedWon: row.is_closed_won, isClosedLost: row.is_closed_lost,
      },
      owner: { id: row.owner_user_id, name: row.owner_name },
      expectedCloseDate: row.expected_close_date, version: row.version,
      team: team.rows.map((member) => ({
        userId: member.user_id, name: member.full_name, email: member.email,
        role: member.team_role, addedAt: member.added_at,
      })),
      createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) { next(error); }
});

opportunitiesRouter.patch("/:opportunityId", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  const parsed = opportunityPatch.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide an expectedVersion and at least one valid opportunity field.");
    return;
  }

  const auth = request.auth!;
  const value = parsed.data;
  if (value.ownerUserId && !isManager(auth)) {
    response.status(403).json({ error: { code: "OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can reassign opportunity owners." } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentResult = await client.query(
      `SELECT o.id, o.company_id, o.name, o.amount, o.currency, o.pipeline_id, o.stage_id,
              o.owner_user_id, o.expected_close_date, o.version,
              s.is_closed_won, s.is_closed_lost
       FROM opportunities o
       JOIN pipeline_stages s ON s.id = o.stage_id AND s.pipeline_id = o.pipeline_id
                            AND s.organization_id = o.organization_id
       WHERE o.id = $1 AND o.organization_id = $2
       FOR UPDATE OF o`,
      [request.params.opportunityId, auth.organizationId],
    );
    if (!currentResult.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    const current = currentResult.rows[0];
    if (value.pipelineId && value.pipelineId !== current.pipeline_id && auth.role === "sales_rep") {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "PIPELINE_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can move opportunities between pipelines." } });
      return;
    }
    if (current.version !== value.expectedVersion) {
      await client.query("ROLLBACK");
      response.status(409).json({
        error: { code: "OPPORTUNITY_VERSION_CONFLICT", message: "This opportunity has changed. Reload it before applying your update." },
        currentVersion: current.version,
      });
      return;
    }
    if (!(await canEditOpportunity(current.id, auth.organizationId, auth, current.owner_user_id))) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot edit this opportunity." } });
      return;
    }

    const pipelineId = value.pipelineId ?? current.pipeline_id;
    const stageId = value.stageId ?? current.stage_id;
    let destinationStage = {
      is_closed_won: current.is_closed_won,
      is_closed_lost: current.is_closed_lost,
      is_active: true,
      pipeline_is_active: true,
      pipeline_id: current.pipeline_id,
    };

    if (pipelineId !== current.pipeline_id || stageId !== current.stage_id) {
      const pipeline = await client.query(
        "SELECT id, is_active FROM pipelines WHERE id = $1 AND organization_id = $2 FOR SHARE",
        [pipelineId, auth.organizationId],
      );
      if (!pipeline.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline was not found in this organization." } });
        return;
      }
      const stage = await client.query(
        `SELECT s.id, s.pipeline_id, s.is_active, s.is_closed_won, s.is_closed_lost,
                p.is_active AS pipeline_is_active
         FROM pipeline_stages s
         JOIN pipelines p ON p.id = s.pipeline_id AND p.organization_id = s.organization_id
         WHERE s.organization_id = $1 AND s.id = $2
         FOR SHARE OF s, p`,
        [auth.organizationId, stageId],
      );
      if (!stage.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "STAGE_NOT_FOUND", message: "Stage was not found in this organization." } });
        return;
      }
      destinationStage = stage.rows[0];
      if (destinationStage.pipeline_id !== pipelineId) {
        await client.query("ROLLBACK");
        response.status(422).json({ error: { code: "STAGE_PIPELINE_MISMATCH", message: "The selected stage does not belong to the selected pipeline." } });
        return;
      }
      if (!pipeline.rows[0].is_active || !destinationStage.pipeline_is_active || !destinationStage.is_active) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: { code: "PIPELINE_OR_STAGE_INACTIVE", message: "Opportunities can only be assigned to active pipelines and stages." } });
        return;
      }

      if ((current.is_closed_won || current.is_closed_lost) && stageId !== current.stage_id) {
        if (destinationStage.is_closed_won || destinationStage.is_closed_lost) {
          await client.query("ROLLBACK");
          response.status(409).json({ error: { code: "CLOSED_OPPORTUNITY_REOPEN_REQUIRED", message: "Reopen a closed opportunity into an open stage before closing it with a different outcome." } });
          return;
        }
        if (!isManager(auth)) {
          await client.query("ROLLBACK");
          response.status(403).json({ error: { code: "REOPEN_FORBIDDEN", message: "Only CRM administrators and sales managers can reopen a closed opportunity." } });
          return;
        }
      }
    }

    if (value.companyId) {
      const company = await client.query(
        "SELECT 1 FROM companies WHERE organization_id = $1 AND id = $2",
        [auth.organizationId, value.companyId],
      );
      if (!company.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "COMPANY_NOT_FOUND", message: "Company was not found in this organization." } });
        return;
      }
    }
    if (value.ownerUserId) {
      const owner = await client.query(
        `SELECT 1 FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1 AND m.user_id = $2
           AND m.is_active = TRUE AND u.is_active = TRUE`,
        [auth.organizationId, value.ownerUserId],
      );
      if (!owner.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "OWNER_NOT_FOUND", message: "The selected owner is not an active member of this organization." } });
        return;
      }
    }

    const updated = await client.query(
      `UPDATE opportunities
       SET company_id = CASE WHEN $3 THEN $4::uuid ELSE company_id END,
           name = COALESCE($5, name),
           amount = COALESCE($6, amount),
           currency = COALESCE($7, currency),
           pipeline_id = $8,
           stage_id = $9,
           owner_user_id = COALESCE($10, owner_user_id),
           expected_close_date = CASE WHEN $11 THEN $12::date ELSE expected_close_date END,
           version = version + 1,
           updated_at = now()
       WHERE id = $1 AND organization_id = $2 AND version = $13
       RETURNING id, company_id, name, amount, currency, pipeline_id, stage_id,
                 owner_user_id, expected_close_date, version, created_at, updated_at`,
      [
        current.id, auth.organizationId, value.companyId !== undefined, value.companyId ?? null,
        value.name ?? null, value.amount ?? null, value.currency ?? null,
        pipelineId, stageId, value.ownerUserId ?? null,
        value.expectedCloseDate !== undefined, value.expectedCloseDate ?? null,
        value.expectedVersion,
      ],
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "OPPORTUNITY_VERSION_CONFLICT", message: "This opportunity has changed. Reload it before applying your update." } });
      return;
    }

    const stageChanged = stageId !== current.stage_id;
    const action = stageChanged ? "opportunity.stage_changed" : "opportunity.updated";
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'opportunity',$3,$4,$5::jsonb)",
      [auth.organizationId, auth.userId, current.id, action, JSON.stringify({
        fields: Object.keys(value).filter((field) => field !== "expectedVersion"),
        previousStageId: stageChanged ? current.stage_id : undefined,
        nextStageId: stageChanged ? stageId : undefined,
        previousVersion: current.version,
        nextVersion: updated.rows[0].version,
      })],
    );
    await client.query("COMMIT");

    const row = updated.rows[0];
    response.json({ data: {
      id: row.id, companyId: row.company_id, name: row.name, amount: Number(row.amount),
      currency: row.currency, pipelineId: row.pipeline_id, stageId: row.stage_id,
      ownerUserId: row.owner_user_id, expectedCloseDate: row.expected_close_date,
      version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    const code = (error as { code?: string }).code;
    if (code === "23503") {
      response.status(404).json({ error: { code: "RELATED_RECORD_NOT_FOUND", message: "A selected related record was not found in this organization." } });
      return;
    }
    if (code === "23514") {
      response.status(400).json({ error: { code: "INVALID_OPPORTUNITY", message: "The opportunity violates a database constraint." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

opportunitiesRouter.get("/:opportunityId/team", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  try {
    const opportunity = await pool.query(
      "SELECT id, owner_user_id FROM opportunities WHERE id = $1 AND organization_id = $2",
      [request.params.opportunityId, request.auth!.organizationId],
    );
    if (!opportunity.rowCount) {
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    const row = opportunity.rows[0];
    if (request.auth!.role === "sales_rep") {
      const access = await pool.query(
        "SELECT 1 FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
        [request.auth!.organizationId, row.id, request.auth!.userId],
      );
      if (row.owner_user_id !== request.auth!.userId && !access.rowCount) {
        response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
        return;
      }
    }
    const team = await pool.query(
      `SELECT tm.user_id, u.full_name, u.email, tm.team_role, tm.added_at
       FROM opportunity_team_members tm JOIN users u ON u.id = tm.user_id
       WHERE tm.organization_id = $1 AND tm.opportunity_id = $2
       ORDER BY u.full_name ASC`,
      [request.auth!.organizationId, row.id],
    );
    response.json({ data: team.rows.map((member) => ({
      userId: member.user_id, name: member.full_name, email: member.email,
      role: member.team_role, addedAt: member.added_at,
    })) });
  } catch (error) { next(error); }
});

opportunitiesRouter.post("/:opportunityId/team", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  const parsed = teamMemberInput.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide a valid organization user and team role.");
    return;
  }

  const auth = request.auth!;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const opportunity = await client.query(
      "SELECT id, owner_user_id FROM opportunities WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.opportunityId, auth.organizationId],
    );
    if (!opportunity.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    const row = opportunity.rows[0];
    if (!canManageTeam(auth, row.owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "TEAM_MANAGEMENT_FORBIDDEN", message: "Only CRM administrators, sales managers or the opportunity owner can manage its team." } });
      return;
    }
    if (parsed.data.userId === row.owner_user_id) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "OWNER_ALREADY_ASSIGNED", message: "The opportunity owner is not a separate team member." } });
      return;
    }

    const member = await client.query(
      `SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.user_id = $2
         AND m.is_active = TRUE AND u.is_active = TRUE`,
      [auth.organizationId, parsed.data.userId],
    );
    if (!member.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "TEAM_MEMBER_NOT_FOUND", message: "The selected user is not an active member of this organization." } });
      return;
    }

    const previous = await client.query(
      "SELECT team_role FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3 FOR UPDATE",
      [auth.organizationId, row.id, parsed.data.userId],
    );
    if (previous.rowCount && previous.rows[0].team_role === parsed.data.role) {
      await client.query("COMMIT");
      response.json({ data: { userId: parsed.data.userId, role: parsed.data.role, unchanged: true } });
      return;
    }

    await client.query(
      `INSERT INTO opportunity_team_members(organization_id, opportunity_id, user_id, team_role)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (organization_id, opportunity_id, user_id)
       DO UPDATE SET team_role = EXCLUDED.team_role`,
      [auth.organizationId, row.id, parsed.data.userId, parsed.data.role],
    );
    await client.query(
      "UPDATE opportunities SET version = version + 1, updated_at = now() WHERE id = $1 AND organization_id = $2",
      [row.id, auth.organizationId],
    );
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'opportunity',$3,$4,$5::jsonb)",
      [auth.organizationId, auth.userId, row.id, previous.rowCount ? "opportunity.team_member_role_changed" : "opportunity.team_member_added",
       JSON.stringify({ userId: parsed.data.userId, role: parsed.data.role })],
    );
    await client.query("COMMIT");
    response.status(previous.rowCount ? 200 : 201).json({
      data: { userId: parsed.data.userId, role: parsed.data.role, unchanged: false },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

opportunitiesRouter.delete("/:opportunityId/team/:userId", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId) || !isUuid(request.params.userId)) {
    validationError(response, "Provide valid opportunity and user IDs.");
    return;
  }
  const auth = request.auth!;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const opportunity = await client.query(
      "SELECT id, owner_user_id FROM opportunities WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.opportunityId, auth.organizationId],
    );
    if (!opportunity.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    const row = opportunity.rows[0];
    if (!canManageTeam(auth, row.owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "TEAM_MANAGEMENT_FORBIDDEN", message: "Only CRM administrators, sales managers or the opportunity owner can manage its team." } });
      return;
    }
    const removed = await client.query(
      "DELETE FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3 RETURNING user_id",
      [auth.organizationId, row.id, request.params.userId],
    );
    if (!removed.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "TEAM_MEMBER_NOT_FOUND", message: "The opportunity team member was not found." } });
      return;
    }
    await client.query(
      "UPDATE opportunities SET version = version + 1, updated_at = now() WHERE id = $1 AND organization_id = $2",
      [row.id, auth.organizationId],
    );
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'opportunity',$3,'opportunity.team_member_removed',$4::jsonb)",
      [auth.organizationId, auth.userId, row.id, JSON.stringify({ userId: request.params.userId })],
    );
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});
