import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { canEditLead, requireAuth, type AuthContext } from "../middleware/auth";

type EntityType = "lead" | "contact";

const activityKinds = ["task", "call", "email", "meeting", "note"] as const;
const managerRoles = ["crm_admin", "sales_manager"] as const;
const uuid = z.string().uuid();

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

const activitySelect = \`
  SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.completed_at,
         a.owner_user_id, owner.full_name AS owner_name,
         a.created_by_user_id, creator.full_name AS creator_name,
         a.created_at, a.updated_at, a.version
  FROM activities a
  JOIN users owner ON owner.id = a.owner_user_id
  JOIN users creator ON creator.id = a.created_by_user_id
\`;

function isUuid(value: string | string[] | undefined): value is string {
  return typeof value === "string" && uuid.safeParse(value).success;
}

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

function isManager(auth: AuthContext): boolean {
  return managerRoles.includes(auth.role as typeof managerRoles[number]);
}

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

async function activeOrganizationMember(organizationId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    \`SELECT 1
     FROM organization_memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = $1 AND m.user_id = $2
       AND m.is_active = TRUE AND u.is_active = TRUE\`,
    [organizationId, userId],
  );
  return Boolean(result.rowCount);
}

/**
 * Lead and contact activity routes share one implementation. The table and FK
 * column are selected from a closed union, never from a request value.
 */
function createEntityActivitiesRouter(entityType: EntityType) {
  const router = Router();
  router.use(requireAuth);

  const table = entityType === "lead" ? "leads" : "contacts";
  const foreignKey = entityType === "lead" ? "lead_id" : "contact_id";
  const entityLabel = entityType === "lead" ? "Lead" : "Contact";
  const notFoundCode = entityType === "lead" ? "LEAD_NOT_FOUND" : "CONTACT_NOT_FOUND";

  router.get("/:entityId/activities", async (request, response, next) => {
    if (!isUuid(request.params.entityId)) {
      validationError(response, \`Provide a valid \${entityType} ID.\`);
      return;
    }

    try {
      // The parent lookup scopes reads to the authenticated organization.
      const parent = await pool.query(
        \`SELECT id FROM \${table} WHERE id = $1 AND organization_id = $2\`,
        [request.params.entityId, request.auth!.organizationId],
      );
      if (!parent.rowCount) {
        response.status(404).json({ error: { code: notFoundCode, message: \`\${entityLabel} was not found.\` } });
        return;
      }

      const page = Math.min(100000, Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1));
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "30"), 10) || 30));
      const kind = request.query.kind;
      if (kind !== undefined && (typeof kind !== "string" || !activityKinds.includes(kind as typeof activityKinds[number]))) {
        validationError(response, "Provide a valid activity kind.");
        return;
      }

      const values: unknown[] = [request.auth!.organizationId, request.params.entityId];
      const kindClause = kind ? (values.push(kind), " AND a.kind = $" + values.length) : "";
      const where = \` WHERE a.organization_id = $1 AND a.\${foreignKey} = $2\` + kindClause;
      const count = await pool.query("SELECT count(*)::int AS total FROM activities a" + where, values);
      values.push(pageSize, (page - 1) * pageSize);
      const rows = await pool.query(
        activitySelect + where +
        " ORDER BY a.created_at DESC, a.id DESC LIMIT $" + (values.length - 1) + " OFFSET $" + values.length,
        values,
      );

      response.json({
        data: rows.rows.map(activityDto),
        meta: { page, pageSize, total: count.rows[0].total },
      });
    } catch (error) { next(error); }
  });

  router.post("/:entityId/activities", async (request, response, next) => {
    if (!isUuid(request.params.entityId)) {
      validationError(response, \`Provide a valid \${entityType} ID.\`);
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
      response.status(403).json({
        error: { code: "ACTIVITY_OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can assign an activity to another user." },
      });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const parent = await client.query(
        \`SELECT owner_user_id FROM \${table}
         WHERE id = $1 AND organization_id = $2
         FOR UPDATE\`,
        [request.params.entityId, auth.organizationId],
      );
      if (!parent.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: notFoundCode, message: \`\${entityLabel} was not found.\` } });
        return;
      }

      if (!canEditLead(auth, parent.rows[0].owner_user_id)) {
        await client.query("ROLLBACK");
        response.status(403).json({
          error: { code: "FORBIDDEN", message: \`You cannot create activities for this \${entityType}.\` },
        });
        return;
      }

      const member = await client.query(
        \`SELECT 1
         FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1 AND m.user_id = $2
           AND m.is_active = TRUE AND u.is_active = TRUE\`,
        [auth.organizationId, ownerUserId],
      );
      if (!member.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({
          error: { code: "ACTIVITY_OWNER_NOT_FOUND", message: "The activity owner is not an active member of this organization." },
        });
        return;
      }

      const created = await client.query(
        \`INSERT INTO activities(
           organization_id, kind, subject, body, due_at, owner_user_id,
           created_by_user_id, \${foreignKey}
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id\`,
        [
          auth.organizationId, value.kind, value.subject, value.body ?? null,
          value.dueAt ?? null, ownerUserId, auth.userId, request.params.entityId,
        ],
      );
      const activityId = created.rows[0].id;
      const relationship = entityType === "lead" ? { leadId: request.params.entityId } : { contactId: request.params.entityId };
      await client.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'activity',$3,'activity.created',$4::jsonb)",
        [auth.organizationId, auth.userId, activityId, JSON.stringify({
          entityType, ...relationship, kind: value.kind, ownerUserId,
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

  return router;
}

export const leadActivitiesRouter = createEntityActivitiesRouter("lead");
export const contactActivitiesRouter = createEntityActivitiesRouter("contact");

/**
 * Updates lead/contact activities through one stable resource path. Opportunity
 * activities retain their existing permission-aware endpoint for team access.
 */
export const entityActivityUpdatesRouter = Router();
entityActivityUpdatesRouter.use(requireAuth);

entityActivityUpdatesRouter.patch("/:activityId", async (request, response, next) => {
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
    response.status(403).json({
      error: { code: "ACTIVITY_OWNER_CHANGE_FORBIDDEN", message: "Only CRM administrators and sales managers can reassign an activity." },
    });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentResult = await client.query(
      \`SELECT a.id, a.kind, a.subject, a.body, a.due_at, a.completed_at,
              a.owner_user_id, a.created_by_user_id, a.version,
              a.lead_id, a.contact_id,
              COALESCE(l.owner_user_id, c.owner_user_id) AS entity_owner_user_id
       FROM activities a
       LEFT JOIN leads l
         ON l.id = a.lead_id AND l.organization_id = a.organization_id
       LEFT JOIN contacts c
         ON c.id = a.contact_id AND c.organization_id = a.organization_id
       WHERE a.id = $1 AND a.organization_id = $2
         AND (a.lead_id IS NOT NULL OR a.contact_id IS NOT NULL)
       FOR UPDATE OF a\`,
      [request.params.activityId, auth.organizationId],
    );
    if (!currentResult.rowCount) {
      await client.query("ROLLBACK");
      response.status(404).json({ error: { code: "ACTIVITY_NOT_FOUND", message: "Activity was not found." } });
      return;
    }

    const current = currentResult.rows[0];
    const canEditEntity = canEditLead(auth, current.entity_owner_user_id);
    const isActivityOwnerOrCreator =
      current.owner_user_id === auth.userId || current.created_by_user_id === auth.userId;
    if (!canEditEntity && !isActivityOwnerOrCreator) {
      await client.query("ROLLBACK");
      response.status(403).json({ error: { code: "ACTIVITY_UPDATE_FORBIDDEN", message: "You cannot update this activity." } });
      return;
    }

    if (Number(current.version) !== value.expectedVersion) {
      await client.query("ROLLBACK");
      response.status(409).json({
        error: { code: "ACTIVITY_VERSION_CONFLICT", message: "This activity changed. Reload it before applying your update." },
        currentVersion: Number(current.version),
      });
      return;
    }

    if (value.completed !== undefined && current.kind !== "task") {
      await client.query("ROLLBACK");
      response.status(422).json({
        error: { code: "ACTIVITY_COMPLETION_NOT_SUPPORTED", message: "Only tasks can be marked complete." },
      });
      return;
    }

    if (value.ownerUserId && !(await activeOrganizationMember(auth.organizationId, value.ownerUserId))) {
      await client.query("ROLLBACK");
      response.status(404).json({
        error: { code: "ACTIVITY_OWNER_NOT_FOUND", message: "The activity owner is not an active member of this organization." },
      });
      return;
    }

    const updated = await client.query(
      \`UPDATE activities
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
       RETURNING id\`,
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

    const entityType = current.lead_id ? "lead" : "contact";
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES ($1,$2,'activity',$3,'activity.updated',$4::jsonb)",
      [auth.organizationId, auth.userId, current.id, JSON.stringify({
        entityType,
        fields: Object.keys(value).filter((field) => field !== "expectedVersion"),
        previousVersion: Number(current.version),
        nextVersion: Number(current.version) + 1,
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
