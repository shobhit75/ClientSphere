import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { canEditLead, requireAuth, requireRoles } from "../middleware/auth";

export const leadScoringRouter = Router();
leadScoringRouter.use(requireAuth);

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

const uuid = z.string().uuid();

leadScoringRouter.post("/:leadId/score", requireRoles("crm_admin", "sales_manager", "sales_rep"), async (request, response, next) => {
  if (!z.object({}).strict().safeParse(request.body ?? {}).success) {
    response.status(400).json({
      error: { code: "SCORING_INPUT_FORBIDDEN", message: "Scoring signals are derived from CRM records; do not submit feature values." },
    });
    return;
  }

  const parsedLeadId = uuid.safeParse(request.params.leadId);
  if (!parsedLeadId.success) {
    response.status(400).json({ error: { code: "INVALID_LEAD_ID", message: "Provide a valid lead ID." } });
    return;
  }

  const auth = request.auth!;
  try {
    // Query only the active tenant. Raw names and email addresses never leave PostgreSQL.
    const selected = await pool.query(
      "SELECT l.id, l.source, l.status, l.owner_user_id, l.updated_at::text AS updated_at, " +
      "(l.email IS NOT NULL AND l.email ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') AS has_valid_email, " +
      "(NULLIF(btrim(l.company_name), '') IS NOT NULL) AS has_company, " +
      "(NULLIF(btrim(l.job_title), '') IS NOT NULL) AS has_job_title, " +
      "GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - l.created_at)) / 86400))::int AS age_days, " +
      "(SELECT COUNT(*)::int FROM activities a WHERE a.organization_id = l.organization_id " +
      "AND a.lead_id = l.id AND a.created_at >= now() - interval '30 days') AS activity_count_30d " +
      "FROM leads l WHERE l.id = $1 AND l.organization_id = $2",
      [parsedLeadId.data, auth.organizationId],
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

    let serviceUrl = process.env.INTELLIGENCE_SERVICE_URL || "http://localhost:8000";
    while (serviceUrl.endsWith("/")) serviceUrl = serviceUrl.slice(0, -1);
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

    const parsedResponse = scoringResponseSchema.safeParse(serviceBody);
    if (!parsedResponse.success || parsedResponse.data.results.length !== 1 ||
        parsedResponse.data.results[0].lead_id !== lead.id ||
        parsedResponse.data.results[0].scoring_version !== parsedResponse.data.scoring_version) {
      response.status(502).json({ error: { code: "INVALID_SCORING_RESPONSE", message: "The scoring service returned an invalid result." } });
      return;
    }

    // Do not save a score calculated from stale lead fields.
    const latest = await pool.query(
      "SELECT updated_at::text AS updated_at FROM leads WHERE id = $1 AND organization_id = $2",
      [lead.id, auth.organizationId],
    );
    if (!latest.rowCount || latest.rows[0].updated_at !== lead.updated_at) {
      response.status(409).json({ error: { code: "LEAD_CHANGED_DURING_SCORING", message: "The lead changed while its score was being calculated. Retry the scoring request." } });
      return;
    }

    const scored = parsedResponse.data.results[0];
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
        method: parsedResponse.data.method,
        limitations: parsedResponse.data.limitations,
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
