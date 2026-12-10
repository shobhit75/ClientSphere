import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { canEditLead, requireAuth, requireRoles } from "../middleware/auth";

export const leadsRouter = Router();
leadsRouter.use(requireAuth);
const statuses = ["new", "contacted", "qualified", "unqualified", "converted"] as const;
const leadInput = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  companyName: z.string().trim().max(200).optional().nullable(),
  jobTitle: z.string().trim().max(120).optional().nullable(),
  source: z.string().trim().min(1).max(80).default("manual"),
});
const leadPatch = leadInput.partial().extend({ status: z.enum(statuses).optional(), ownerUserId: z.string().uuid().optional() });

leadsRouter.get("/", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const status = request.query.status ? z.enum(statuses).safeParse(request.query.status) : null;
    if (status && !status.success) {
      response.status(400).json({ error: { code: "INVALID_STATUS", message: "Choose a valid lead status." } });
      return;
    }
    const values: unknown[] = [request.auth!.organizationId];
    let filter = "";
    if (status?.success) { values.push(status.data); filter = " AND status = $2"; }
    const count = await pool.query("SELECT count(*)::int AS total FROM leads WHERE organization_id = $1" + filter, values);
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      "SELECT id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, created_at, updated_at FROM leads WHERE organization_id = $1" + filter + " ORDER BY created_at DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values
    );
    response.json({
      data: rows.rows.map((row) => ({
        id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
        companyName: row.company_name, jobTitle: row.job_title, source: row.source,
        status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id,
        createdAt: row.created_at, updatedAt: row.updated_at,
      })),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

leadsRouter.get("/:leadId", async (request, response, next) => {
  try {
    const result = await pool.query(
      "SELECT id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, created_at, updated_at FROM leads WHERE id = $1 AND organization_id = $2",
      [request.params.leadId, request.auth!.organizationId]
    );
    if (!result.rowCount) {
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    const row = result.rows[0];
    response.json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      companyName: row.company_name, jobTitle: row.job_title, source: row.source,
      status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id,
      createdAt: row.created_at, updatedAt: row.updated_at,
    } });
  } catch (error) { next(error); }
});


const scoringResponseSchema = z.object({
  method: z.literal("deterministic_rules"),
  scoring_version: z.string().min(1),
  limitations: z.array(z.string()),
  results: z.array(z.object({
    lead_id: z.string().uuid(),
    score: z.number().int().min(0).max(100),
    band: z.enum(["high", "medium", "low", "not_actionable"]),
    actionable: z.boolean(),
    scoring_version: z.string().min(1),
    factors: z.array(z.object({
      key: z.string(),
      label: z.string(),
      points: z.number().int().min(0),
      maximum_points: z.number().int().min(0),
      reason: z.string(),
    }).strict()),
  }).strict()),
}).strict();

leadsRouter.post("/:leadId/score", requireRoles("crm_admin", "sales_manager", "sales_rep"), async (request, response, next) => {
  const emptyBody = z.object({}).strict().safeParse(request.body ?? {});
  if (!emptyBody.success) {
    response.status(400).json({
      error: { code: "SCORING_INPUT_FORBIDDEN", message: "Scoring signals are derived from CRM records; do not submit feature values." },
    });
    return;
  }

  const leadId = z.string().uuid().safeParse(request.params.leadId);
  if (!leadId.success) {
    response.status(400).json({ error: { code: "INVALID_LEAD_ID", message: "Provide a valid lead ID." } });
    return;
  }

  const auth = request.auth!;
  try {
    // Select only from the authenticated tenant. PII never leaves PostgreSQL;
    // Python receives booleans and aggregate activity counts, not email/name.
    const selected = await pool.query(
      `SELECT l.id, l.source, l.status, l.owner_user_id,
              l.updated_at::text AS updated_at,
              (l.email IS NOT NULL AND l.email ~* '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+ async (request, response, next) => {
  const parsed = leadInput.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the lead fields and try again.", details: parsed.error.flatten().fieldErrors } });
    return;
  }
  const auth = request.auth!;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = parsed.data;
    const result = await client.query(
      "INSERT INTO leads (organization_id, first_name, last_name, email, normalized_email, company_name, job_title, source, owner_user_id, created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, created_at",
      [auth.organizationId, value.firstName, value.lastName, value.email ?? null, value.email?.toLowerCase() ?? null, value.companyName ?? null, value.jobTitle ?? null, value.source, auth.userId, auth.userId]
    );
    const row = result.rows[0];
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'lead',$3,'lead.created',$4::jsonb)",
      [auth.organizationId, auth.userId, row.id, JSON.stringify({ source: value.source })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      companyName: row.company_name, jobTitle: row.job_title, source: row.source,
      status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DUPLICATE_LEAD", message: "A lead with this email already exists in this organization." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

leadsRouter.patch("/:leadId", async (request, response, next) => {
  const parsed = leadPatch.safeParse(request.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide at least one valid field to update." } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM leads WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.leadId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    const auth = request.auth!;
    if (!canEditLead(auth, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot edit this lead." } });
      return;
    }
    if (parsed.data.ownerUserId && auth.role !== "crm_admin" && auth.role !== "sales_manager") {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can reassign leads." } });
      return;
    }
    const value = parsed.data;
    const result = await client.query(
      "UPDATE leads SET first_name = COALESCE($3, first_name), last_name = COALESCE($4, last_name), email = COALESCE($5, email), normalized_email = COALESCE($6, normalized_email), company_name = COALESCE($7, company_name), job_title = COALESCE($8, job_title), source = COALESCE($9, source), status = COALESCE($10, status), owner_user_id = COALESCE($11, owner_user_id), updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, updated_at",
      [request.params.leadId, auth.organizationId, value.firstName ?? null, value.lastName ?? null, value.email ?? null, value.email?.toLowerCase() ?? null, value.companyName ?? null, value.jobTitle ?? null, value.source ?? null, value.status ?? null, value.ownerUserId ?? null]
    );
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'lead',$3,'lead.updated',$4::jsonb)",
      [auth.organizationId, auth.userId, result.rows[0].id, JSON.stringify({ fields: Object.keys(value) })]
    );
    await client.query("COMMIT");
    const row = result.rows[0];
    response.json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      companyName: row.company_name, jobTitle: row.job_title, source: row.source,
      status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id, updatedAt: row.updated_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DUPLICATE_LEAD", message: "Another lead in this organization uses that email." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

leadsRouter.delete("/:leadId", async (request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM leads WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.leadId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    if (!canEditLead(request.auth!, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot delete this lead." } });
      return;
    }
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action) VALUES ($1,$2,'lead',$3,'lead.deleted')",
      [request.auth!.organizationId, request.auth!.userId, existing.rows[0].id]
    );
    await client.query("DELETE FROM leads WHERE id = $1 AND organization_id = $2", [request.params.leadId, request.auth!.organizationId]);
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});
) AS has_valid_email,
              (NULLIF(btrim(l.company_name), '') IS NOT NULL) AS has_company,
              (NULLIF(btrim(l.job_title), '') IS NOT NULL) AS has_job_title,
              GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - l.created_at)) / 86400))::int AS age_days,
              (SELECT COUNT(*)::int
                 FROM activities a
                WHERE a.organization_id = l.organization_id
                  AND a.lead_id = l.id
                  AND a.created_at >= now() - interval '30 days') AS activity_count_30d
         FROM leads l
        WHERE l.id = $1 AND l.organization_id = $2`,
      [leadId.data, auth.organizationId],
    );

    if (!selected.rowCount) {
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    const lead = selected.rows[0];
    if (!canEditLead(auth, lead.owner_user_id)) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot score this lead." } });
      return;
    }

    const serviceUrl = (process.env.INTELLIGENCE_SERVICE_URL || "http://localhost:8000").replace(/\\/+$/, "");
    const serviceToken = process.env.INTELLIGENCE_SERVICE_TOKEN;
    if (!serviceToken) {
      response.status(503).json({ error: { code: "INTELLIGENCE_UNAVAILABLE", message: "Lead scoring is not configured." } });
      return;
    }

    let serviceBody: unknown;
    try {
      const serviceResponse = await fetch(serviceUrl + "/v1/leads/score", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Service-Token": serviceToken,
        },
        body: JSON.stringify({
          leads: [{
            lead_id: lead.id,
            source: lead.source,
            status: lead.status,
            has_valid_email: Boolean(lead.has_valid_email),
            has_company: Boolean(lead.has_company),
            has_job_title: Boolean(lead.has_job_title),
            activity_count_30d: Number(lead.activity_count_30d),
            age_days: Number(lead.age_days),
          }],
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!serviceResponse.ok) {
        response.status(503).json({ error: { code: "INTELLIGENCE_UNAVAILABLE", message: "The scoring service is temporarily unavailable." } });
        return;
      }
      serviceBody = await serviceResponse.json();
    } catch {
      response.status(503).json({ error: { code: "INTELLIGENCE_UNAVAILABLE", message: "The scoring service could not be reached." } });
      return;
    }

    const parsed = scoringResponseSchema.safeParse(serviceBody);
    if (!parsed.success || parsed.data.results.length !== 1 ||
        parsed.data.results[0].lead_id !== lead.id ||
        parsed.data.results[0].scoring_version !== parsed.data.scoring_version) {
      response.status(502).json({ error: { code: "INVALID_SCORING_RESPONSE", message: "The scoring service returned an invalid result." } });
      return;
    }

    // A changed lead must be rescored from the newer snapshot, not overwritten
    // by a response calculated from stale source/status/profile fields.
    const latest = await pool.query(
      "SELECT updated_at::text AS updated_at FROM leads WHERE id = $1 AND organization_id = $2",
      [lead.id, auth.organizationId],
    );
    if (!latest.rowCount || latest.rows[0].updated_at !== lead.updated_at) {
      response.status(409).json({ error: { code: "LEAD_CHANGED_DURING_SCORING", message: "The lead changed while its score was being calculated. Retry the scoring request." } });
      return;
    }

    const scored = parsed.data.results[0];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        "UPDATE leads SET score = $3 WHERE id = $1 AND organization_id = $2 AND updated_at::text = $4 RETURNING score",
        [lead.id, auth.organizationId, scored.score, lead.updated_at],
      );
      if (!saved.rowCount) {
        await client.query("ROLLBACK");
        response.status(409).json({ error: { code: "LEAD_CHANGED_DURING_SCORING", message: "The lead changed while its score was being saved. Retry the scoring request." } });
        return;
      }
      await client.query(
        "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'lead',$3,'lead.scored',$4::jsonb)",
        [auth.organizationId, auth.userId, lead.id, JSON.stringify({
          score: scored.score,
          band: scored.band,
          actionable: scored.actionable,
          scoringVersion: scored.scoring_version,
        })],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    response.json({
      data: {
        leadId: lead.id,
        score: scored.score,
        band: scored.band,
        actionable: scored.actionable,
        scoringVersion: scored.scoring_version,
        method: parsed.data.method,
        limitations: parsed.data.limitations,
        factors: scored.factors.map((factor) => ({
          key: factor.key,
          label: factor.label,
          points: factor.points,
          maximumPoints: factor.maximum_points,
          reason: factor.reason,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

leadsRouter.post("/", requireRoles("crm_admin", "sales_manager", "sales_rep", "marketing"), async (request, response, next) => {
  const parsed = leadInput.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the lead fields and try again.", details: parsed.error.flatten().fieldErrors } });
    return;
  }
  const auth = request.auth!;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = parsed.data;
    const result = await client.query(
      "INSERT INTO leads (organization_id, first_name, last_name, email, normalized_email, company_name, job_title, source, owner_user_id, created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, created_at",
      [auth.organizationId, value.firstName, value.lastName, value.email ?? null, value.email?.toLowerCase() ?? null, value.companyName ?? null, value.jobTitle ?? null, value.source, auth.userId, auth.userId]
    );
    const row = result.rows[0];
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'lead',$3,'lead.created',$4::jsonb)",
      [auth.organizationId, auth.userId, row.id, JSON.stringify({ source: value.source })]
    );
    await client.query("COMMIT");
    response.status(201).json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      companyName: row.company_name, jobTitle: row.job_title, source: row.source,
      status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id, createdAt: row.created_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DUPLICATE_LEAD", message: "A lead with this email already exists in this organization." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

leadsRouter.patch("/:leadId", async (request, response, next) => {
  const parsed = leadPatch.safeParse(request.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide at least one valid field to update." } });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM leads WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.leadId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    const auth = request.auth!;
    if (!canEditLead(auth, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot edit this lead." } });
      return;
    }
    if (parsed.data.ownerUserId && auth.role !== "crm_admin" && auth.role !== "sales_manager") {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can reassign leads." } });
      return;
    }
    const value = parsed.data;
    const result = await client.query(
      "UPDATE leads SET first_name = COALESCE($3, first_name), last_name = COALESCE($4, last_name), email = COALESCE($5, email), normalized_email = COALESCE($6, normalized_email), company_name = COALESCE($7, company_name), job_title = COALESCE($8, job_title), source = COALESCE($9, source), status = COALESCE($10, status), owner_user_id = COALESCE($11, owner_user_id), updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING id, first_name, last_name, email, company_name, job_title, source, status, score, owner_user_id, updated_at",
      [request.params.leadId, auth.organizationId, value.firstName ?? null, value.lastName ?? null, value.email ?? null, value.email?.toLowerCase() ?? null, value.companyName ?? null, value.jobTitle ?? null, value.source ?? null, value.status ?? null, value.ownerUserId ?? null]
    );
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,'lead',$3,'lead.updated',$4::jsonb)",
      [auth.organizationId, auth.userId, result.rows[0].id, JSON.stringify({ fields: Object.keys(value) })]
    );
    await client.query("COMMIT");
    const row = result.rows[0];
    response.json({ data: {
      id: row.id, firstName: row.first_name, lastName: row.last_name, email: row.email,
      companyName: row.company_name, jobTitle: row.job_title, source: row.source,
      status: row.status, score: Number(row.score), ownerUserId: row.owner_user_id, updatedAt: row.updated_at,
    } });
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      response.status(409).json({ error: { code: "DUPLICATE_LEAD", message: "Another lead in this organization uses that email." } });
      return;
    }
    next(error);
  } finally { client.release(); }
});

leadsRouter.delete("/:leadId", async (request, response, next) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query(
      "SELECT id, owner_user_id FROM leads WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.leadId, request.auth!.organizationId]
    );
    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "Lead was not found." } });
      return;
    }
    if (!canEditLead(request.auth!, existing.rows[0].owner_user_id)) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You cannot delete this lead." } });
      return;
    }
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action) VALUES ($1,$2,'lead',$3,'lead.deleted')",
      [request.auth!.organizationId, request.auth!.userId, existing.rows[0].id]
    );
    await client.query("DELETE FROM leads WHERE id = $1 AND organization_id = $2", [request.params.leadId, request.auth!.organizationId]);
    await client.query("COMMIT");
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});
