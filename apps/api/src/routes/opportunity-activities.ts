import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles, type AuthContext } from "../middleware/auth";

export const opportunityActivitiesRouter = Router();
opportunityActivitiesRouter.use(requireAuth);

const salesRoles = requireRoles("crm_admin", "sales_manager", "sales_rep");
const managerRoles = ["crm_admin", "sales_manager"] as const;
const uuid = z.string().uuid();
const activityKinds = ["task", "call", "email", "meeting", "note"] as const;

const activityCreate = z.object({
  kind: z.enum(activityKinds),
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(10000).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  ownerUserId: uuid.optional(),
}).strict();

const activityPatch = z.object({
  expectedVersion: z.number().int().positive(),
  subject: z.string().trim().min(1).max(200).optional(),
  body: z.string().max(10000).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  ownerUserId: uuid.optional(),
  completed: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== "expectedVersion"), {
  message: "Provide at least one activity field to update.",
});

function isUuid(value: string | string[] | undefined): value is string {
  return typeof value === "string" && uuid.safeParse(value).success;
}

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

function isManager(auth: AuthContext): boolean {
  return managerRoles.includes(auth.role as typeof managerRoles[number]);
}

type OpportunityAccess = {
  ownerUserId: string;
  canRead: boolean;
  canEdit: boolean;
  canManageTeam: boolean;
};

async function getOpportunityAccess(
  opportunityId: string,
  auth: AuthContext,
): Promise<OpportunityAccess | null> {
  const opportunity = await pool.query(
    "SELECT owner_user_id FROM opportunities WHERE id = $1 AND organization_id = $2",
    [opportunityId, auth.organizationId],
  );
  if (!opportunity.rowCount) return null;

  const ownerUserId = opportunity.rows[0].owner_user_id as string;
  if (isManager(auth)) {
    return { ownerUserId, canRead: true, canEdit: true, canManageTeam: true };
  }
  if (auth.role !== "sales_rep") {
    return { ownerUserId, canRead: false, canEdit: false, canManageTeam: false };
  }
  if (ownerUserId === auth.userId) {
    return { ownerUserId, canRead: true, canEdit: true, canManageTeam: true };
  }
  const team = await pool.query(
    "SELECT team_role FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
    [auth.organizationId, opportunityId, auth.userId],
  );
  if (!team.rowCount) {
    return { ownerUserId, canRead: false, canEdit: false, canManageTeam: false };
  }
  return {
    ownerUserId,
    canRead: true,
    canEdit: team.rows[0].team_role === "editor",
    canManageTeam: false,
  };
}

async function activeOrganizationMember(
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1
     FROM organization_memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = $1 AND m.user_id = $2
       AND m.is_active = TRUE AND u.is_active = TRUE`,
    [organizationId, userId],
  );
  return Boolean(result.rowCount);
}

const activitySelect = `
  SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.completed_at,
         a.owner_user_id, owner.full_name AS owner_name,
         a.created_by_user_id, creator.full_name AS creator_name,
         a.created_at, a.updated_at, a.version
  FROM activities a
  JOIN users owner ON owner.id = a.owner_user_id
  JOIN users creator ON creator.id = a.created_by_user_id
`;

function activityDto(row: Record<string, any>) {
  return {
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    body: row.body,
    dueAt: row.due_at,
    completedAt: row.completed_at,
    isCompleted: row.completed_at !== null,
    owner: { id: row.owner_user_id, name: row.owner_name },
    createdBy: { id: row.created_by_user_id, name: row.creator_name },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

/**
 * Candidate search is scoped to one opportunity and only the owner or managers
 * can enumerate its possible team members. It never returns members from
 * another organization and excludes the owner/current team.
 */
opportunityActivitiesRouter.get("/:opportunityId/team/candidates", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  try {
    const access = await getOpportunityAccess(request.params.opportunityId, request.auth!);
    if (!access) {
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }
    if (!access.canManageTeam) {
      response.status(403).json({ error: { code: "TEAM_MANAGEMENT_FORBIDDEN", message: "Only the opportunity owner, a sales manager or a CRM administrator can search team candidates." } });
      return;
    }

    const search = typeof request.query.search === "string"
      ? request.query.search.trim().slice(0, 80)
      : "";
    const limit = Math.min(30, Math.max(1, Number.parseInt(String(request.query.limit ?? "20"), 10) || 20));
    const values: unknown[] = [request.auth!.organizationId, request.params.opportunityId, access.ownerUserId];
    let searchClause = "";
    if (search) {
      values.push("%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%");
      searchClause = " AND (u.full_name ILIKE $" + values.length + " OR u.email ILIKE $" + values.length + ")";
    }
    values.push(limit);
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email, m.role
       FROM organization_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1
         AND m.is_active = TRUE AND u.is_active = TRUE
         AND u.id <> $3
         AND NOT EXISTS (
           SELECT 1 FROM opportunity_team_members tm
           WHERE tm.organization_id = $1
             AND tm.opportunity_id = $2
             AND tm.user_id = u.id
         )` + searchClause +
      " ORDER BY u.full_name ASC, u.id ASC LIMIT $" + values.length,
      values,
    );
    response.json({ data: result.rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      role: row.role,
    })) });
  } catch (error) { next(error); }
});

opportunityActivitiesRouter.get("/:opportunityId/activities", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  try {
    const access = await getOpportunityAccess(request.params.opportunityId, request.auth!);
    if (!access?.canRead) {
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }

    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "30"), 10) || 30));
    const kind = request.query.kind;
    if (kind !== undefined && (typeof kind !== "string" || !activityKinds.includes(kind as typeof activityKinds[number]))) {
      validationError(response, "Provide a valid activity kind.");
      return;
    }

    const values: unknown[] = [request.auth!.organizationId, request.params.opportunityId];
    const kindClause = kind ? (values.push(kind), " AND a.kind = $" + values.length) : "";
    const where = " WHERE a.organization_id = $1 AND a.opportunity_id = $2" + kindClause;
    const count = await pool.query("SELECT count(*)::int AS total FROM activities a" + where, values);
    values.push(pageSize, (page - 1) * pageSize);
    const result = await pool.query(
      activitySelect + where +
      " ORDER BY a.created_at DESC, a.id DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
      values,
    );
    response.json({
      data: result.rows.map(activityDto),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});

opportunityActivitiesRouter.post("/:opportunityId/activities", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.opportunityId)) {
    validationError(response, "Provide a valid opportunity ID.");
    return;
  }
  const parsed = activityCreate.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide a valid activity kind, subject, body, due date and owner.");
    return;
  }

  const auth = request.auth!;
  const value = parsed.data;
  const ownerUserId = value.ownerUserId ?? auth.userId;
  if (value.ownerUserId && value.ownerUserId !== auth.userId && !isManager(auth)) {
    response.status(403).json({ error: { code: "ACTIVITY_OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can assign an activity to another user." } });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const opportunity = await client.query(
      "SELECT owner_user_id FROM opportunities WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [request.params.opportunityId, auth.organizationId],
    );
    if (!opportunity.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "OPPORTUNITY_NOT_FOUND", message: "Opportunity was not found." } });
      return;
    }

    const opportunityOwner = opportunity.rows[0].owner_user_id as string;
    let canEdit = isManager(auth) || opportunityOwner === auth.userId;
    if (!canEdit && auth.role === "sales_rep") {
      const team = await client.query(
        "SELECT team_role FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
        [auth.organizationId, request.params.opportunityId, auth.userId],
      );
      canEdit = team.rows[0]?.team_role === "editor";
    }
    if (!canEdit) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "FORBIDDEN", message: "Only opportunity owners, editors, sales managers and CRM administrators can create activities." } });
      return;
    }

    const member = await client.query(
      `SELECT 1
       FROM organization_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.user_id = $2
         AND m.is_active = TRUE AND u.is_active = TRUE`,
      [auth.organizationId, ownerUserId],
    );
    if (!member.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "ACTIVITY_OWNER_NOT_FOUND", message: "The activity owner is not an active member of this organization." } });
      return;
    }

    const created = await client.query(
      `INSERT INTO activities(
         organization_id, kind, subject, body, due_at, owner_user_id,
         created_by_user_id, opportunity_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id`,
      [
        auth.organizationId, value.kind, value.subject, value.body ?? null,
        value.dueAt ?? null, ownerUserId, auth.userId, request.params.opportunityId,
      ],
    );
    const activityId = created.rows[0].id;
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'activity',$3,'activity.created',$4::jsonb)",
      [auth.organizationId, auth.userId, activityId, JSON.stringify({
        opportunityId: request.params.opportunityId, kind: value.kind, ownerUserId,
      })],
    );
    await client.query("COMMIT");

    const result = await pool.query(
      activitySelect + " WHERE a.id = $1 AND a.organization_id = $2",
      [activityId, auth.organizationId],
    );
    response.status(201).json({ data: activityDto(result.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});

opportunityActivitiesRouter.patch("/activities/:activityId", salesRoles, async (request, response, next) => {
  if (!isUuid(request.params.activityId)) {
    validationError(response, "Provide a valid activity ID.");
    return;
  }
  const parsed = activityPatch.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide an expectedVersion and valid activity update fields.");
    return;
  }

  const auth = request.auth!;
  const value = parsed.data;
  if (value.ownerUserId && !isManager(auth)) {
    response.status(403).json({ error: { code: "ACTIVITY_OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can reassign an activity." } });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentResult = await client.query(
      `SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.completed_at,
              a.owner_user_id, a.created_by_user_id, a.version, a.opportunity_id,
              o.owner_user_id AS opportunity_owner_user_id
       FROM activities a
       JOIN opportunities o ON o.id = a.opportunity_id AND o.organization_id = a.organization_id
       WHERE a.id = $1 AND a.organization_id = $2
       FOR UPDATE OF a`,
      [request.params.activityId, auth.organizationId],
    );
    if (!currentResult.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "ACTIVITY_NOT_FOUND", message: "Activity was not found." } });
      return;
    }
    const current = currentResult.rows[0];

    let canRead = isManager(auth) || current.opportunity_owner_user_id === auth.userId;
    let canEditOpportunity = isManager(auth) || current.opportunity_owner_user_id === auth.userId;
    if (!canRead && auth.role === "sales_rep") {
      const team = await client.query(
        "SELECT team_role FROM opportunity_team_members WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
        [auth.organizationId, current.opportunity_id, auth.userId],
      );
      canRead = Boolean(team.rowCount);
      canEditOpportunity = team.rows[0]?.team_role === "editor";
    }
    if (!canRead) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "ACTIVITY_NOT_FOUND", message: "Activity was not found." } });
      return;
    }
    const isActivityOwnerOrCreator =
      current.owner_user_id === auth.userId || current.created_by_user_id === auth.userId;
    if (!canEditOpportunity && !isActivityOwnerOrCreator) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "ACTIVITY_UPDATE_FORBIDDEN", message: "You cannot update this activity." } });
      return;
    }
    if (current.version !== value.expectedVersion) {
      await client.query("ROLLBACK");
      response.status(409).json({
        error: { code: "ACTIVITY_VERSION_CONFLICT", message: "This activity changed. Reload it before applying your update." },
        currentVersion: current.version,
      });
      return;
    }
    if (value.completed !== undefined && current.kind !== "task") {
      await client.query("ROLLBACK");
      response.status(422).json({ error: { code: "ACTIVITY_COMPLETION_NOT_SUPPORTED", message: "Only tasks can be marked complete." } });
      return;
    }

    if (value.ownerUserId && !(await activeOrganizationMember(auth.organizationId, value.ownerUserId))) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "ACTIVITY_OWNER_NOT_FOUND", message: "The activity owner is not an active member of this organization." } });
      return;
    }

    const updated = await client.query(
      `UPDATE activities
       SET subject = COALESCE($3, subject),
           body = CASE WHEN $4 THEN $5 ELSE body END,
           due_at = CASE WHEN $6 THEN $7::timestamptz ELSE due_at END,
           owner_user_id = COALESCE($8, owner_user_id),
           completed_at = CASE
             WHEN $9 THEN CASE WHEN $10 THEN COALESCE(completed_at, now()) ELSE NULL END
             ELSE completed_at
           END,
           version = version + 1,
           updated_at = now()
       WHERE id = $1 AND organization_id = $2 AND version = $11
       RETURNING id`,
      [
        current.id, auth.organizationId, value.subject ?? null,
        value.body !== undefined, value.body ?? null,
        value.dueAt !== undefined, value.dueAt ?? null,
        value.ownerUserId ?? null, value.completed !== undefined,
        value.completed ?? false, value.expectedVersion,
      ],
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      response.status(409).json({ error: { code: "ACTIVITY_VERSION_CONFLICT", message: "This activity changed. Reload it before applying your update." } });
      return;
    }
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'activity',$3,'activity.updated',$4::jsonb)",
      [auth.organizationId, auth.userId, current.id, JSON.stringify({
        fields: Object.keys(value).filter((field) => field !== "expectedVersion"),
        previousVersion: current.version,
        nextVersion: current.version + 1,
      })],
    );
    await client.query("COMMIT");

    const result = await pool.query(
      activitySelect + " WHERE a.id = $1 AND a.organization_id = $2",
      [current.id, auth.organizationId],
    );
    response.json({ data: activityDto(result.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally { client.release(); }
});
