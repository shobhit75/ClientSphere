import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles } from "../middleware/auth";
import { enqueueAutomationEvent } from "../services/automations";

const managerRoles = ["crm_admin", "sales_manager"] as const;
const uuid = z.string().uuid();

const webhookCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.enum(["lead_capture", "telephony"]),
}).strict();

const webhookPatchSchema = z.object({
  expectedVersion: z.number().int().positive(),
  isEnabled: z.boolean(),
}).strict();

const leadCaptureSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(255).optional().nullable(),
  companyName: z.string().trim().max(200).optional().nullable(),
  jobTitle: z.string().trim().max(120).optional().nullable(),
  source: z.string().trim().min(1).max(80).default("external"),
}).strict();

const telephonySchema = z.object({
  eventType: z.literal("call.completed"),
  leadId: uuid,
  direction: z.enum(["inbound", "outbound"]),
  summary: z.string().trim().max(2000).optional(),
}).strict();

const emailDeliverySchema = z.object({
  channel: z.literal("email"),
  to: z.string().trim().email().max(255),
  subject: z.string().trim().min(1).max(200),
  text: z.string().min(1).max(10000),
}).strict();

const calendarDeliverySchema = z.object({
  channel: z.literal("calendar"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  attendees: z.array(z.string().email().max(255)).max(25).default([]),
}).strict().refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
  message: "Calendar event end must be after its start.",
});

const deliverySchema = z.discriminatedUnion("channel", [
  emailDeliverySchema,
  calendarDeliverySchema,
]);

function validationError(response: Response, message: string): void {
  response.status(400).json({ error: { code: "VALIDATION_ERROR", message } });
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function matchesToken(candidate: string, tokenHash: string): boolean {
  const actual = Buffer.from(sha256(candidate), "hex");
  const expected = Buffer.from(tokenHash.trim(), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function webhookDto(row: Record<string, any>) {
  return {
    id: row.id,
    name: row.name,
    kind: row.integration_kind,
    isEnabled: row.is_enabled,
    version: row.version,
    lastReceivedAt: row.last_received_at,
    createdAt: row.created_at,
  };
}

function deliveryDto(row: Record<string, any>) {
  return {
    id: row.id,
    channel: row.channel,
    provider: row.provider,
    status: row.status,
    attemptCount: row.attempt_count,
    payload: row.payload,
    result: row.result,
    lastError: row.last_error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export const integrationInboundRouter = Router();
integrationInboundRouter.post("/inbound/:webhookId/events", async (request, response, next) => {
  if (!uuid.safeParse(request.params.webhookId).success) {
    validationError(response, "Provide a valid webhook integration ID.");
    return;
  }
  const integrationKey = request.get("x-integration-key");
  const providerEventId = request.get("x-provider-event-id");
  if (!integrationKey || integrationKey.length > 256) {
    response.status(401).json({ error: { code: "INVALID_INTEGRATION_KEY", message: "A valid integration key is required." } });
    return;
  }
  if (!providerEventId || providerEventId.length < 1 || providerEventId.length > 200) {
    validationError(response, "Provide a stable X-Provider-Event-Id for webhook idempotency.");
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const integration = await client.query(
      "SELECT w.id,w.organization_id,w.integration_kind,w.token_hash,w.created_by_user_id " +
      "FROM crm_webhook_integrations w " +
      "JOIN organization_memberships m ON m.organization_id=w.organization_id AND m.user_id=w.created_by_user_id " +
      "JOIN users u ON u.id=w.created_by_user_id " +
      "WHERE w.id=$1 AND w.is_enabled=TRUE AND m.is_active=TRUE AND u.is_active=TRUE FOR SHARE OF w",
      [request.params.webhookId],
    );
    if (!integration.rowCount || !matchesToken(integrationKey, integration.rows[0].token_hash)) {
      await client.query("ROLLBACK");
      response.status(401).json({ error: { code: "INVALID_INTEGRATION_KEY", message: "The webhook integration is unavailable or its key is invalid." } });
      return;
    }

    // Sign the exact JSON bytes with the one-time integration key. The database
    // stores only its hash; the sender supplies the shared key for verification.
    const timestampHeader = request.get("x-webhook-timestamp");
    const signatureHeader = request.get("x-webhook-signature");
    const rawBody = request.rawBody;
    const timestampSeconds = timestampHeader ? Number(timestampHeader) : Number.NaN;
    const signatureMatch = signatureHeader?.match(/^sha256=([a-f0-9]{64})$/i);
    const signatureIsFresh = Number.isSafeInteger(timestampSeconds) &&
      Math.abs(Math.floor(Date.now() / 1000) - timestampSeconds) <= 300;
    if (!timestampHeader || !signatureMatch || !rawBody || !signatureIsFresh) {
      await client.query("ROLLBACK");
      response.status(401).json({ error: { code: "INVALID_WEBHOOK_SIGNATURE", message: "The webhook signature is missing, malformed or outside the five-minute timestamp window." } });
      return;
    }
    const expectedSignature = createHmac("sha256", integrationKey)
      .update(timestampHeader + ".")
      .update(rawBody)
      .digest();
    const providedSignature = Buffer.from(signatureMatch[1], "hex");
    if (!timingSafeEqual(expectedSignature, providedSignature)) {
      await client.query("ROLLBACK");
      response.status(401).json({ error: { code: "INVALID_WEBHOOK_SIGNATURE", message: "The webhook signature could not be verified." } });
      return;
    }

    const webhook = integration.rows[0] as {
      id: string;
      organization_id: string;
      integration_kind: "lead_capture" | "telephony";
      token_hash: string;
      created_by_user_id: string;
    };
    let eventType: string;
    let payload: z.infer<typeof leadCaptureSchema> | z.infer<typeof telephonySchema>;
    if (webhook.integration_kind === "lead_capture") {
      const parsed = leadCaptureSchema.safeParse(request.body);
      if (!parsed.success) {
        await client.query("ROLLBACK");
        validationError(response, "Provide valid name, email, company, title and source fields.");
        return;
      }
      payload = parsed.data;
      eventType = "lead.capture";
    } else {
      const parsed = telephonySchema.safeParse(request.body);
      if (!parsed.success) {
        await client.query("ROLLBACK");
        validationError(response, "Telephony events must be call.completed events with a valid CRM lead ID.");
        return;
      }
      payload = parsed.data;
      eventType = parsed.data.eventType;
    }

    const insertedEvent = await client.query(
      "INSERT INTO crm_integration_events(organization_id,integration_id,provider_event_id,event_type,status) " +
      "VALUES ($1,$2,$3,$4,'processed') ON CONFLICT (integration_id,provider_event_id) DO NOTHING RETURNING id",
      [webhook.organization_id, webhook.id, providerEventId, eventType],
    );
    if (!insertedEvent.rowCount) {
      const existing = await client.query(
        "SELECT id,status,result FROM crm_integration_events WHERE integration_id=$1 AND provider_event_id=$2",
        [webhook.id, providerEventId],
      );
      await client.query("COMMIT");
      response.status(200).json({
        duplicate: true,
        eventId: existing.rows[0].id,
        data: existing.rows[0].result,
      });
      return;
    }

    const integrationEventId = insertedEvent.rows[0].id as string;
    let entityType: string;
    let entityId: string;
    let result: Record<string, unknown>;
    let status: "processed" | "ignored" = "processed";

    if (webhook.integration_kind === "lead_capture") {
      const value = payload as z.infer<typeof leadCaptureSchema>;
      const email = value.email ?? null;
      const normalizedEmail = email?.trim().toLowerCase() ?? null;
      const lead = await client.query(
        "INSERT INTO leads(organization_id,first_name,last_name,email,normalized_email,company_name,job_title,source,owner_user_id,created_by_user_id) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) " +
        "ON CONFLICT (organization_id,normalized_email) WHERE normalized_email IS NOT NULL DO NOTHING " +
        "RETURNING id,status,source,company_name,owner_user_id",
        [
          webhook.organization_id, value.firstName, value.lastName, email, normalizedEmail,
          value.companyName ?? null, value.jobTitle ?? null, value.source,
          webhook.created_by_user_id,
        ],
      );
      if (!lead.rowCount) {
        const existing = await client.query(
          "SELECT id FROM leads WHERE organization_id=$1 AND normalized_email=$2",
          [webhook.organization_id, normalizedEmail],
        );
        entityType = "lead";
        entityId = existing.rows[0].id as string;
        status = "ignored";
        result = { created: false, reason: "duplicate_email", leadId: entityId };
      } else {
        const row = lead.rows[0];
        entityType = "lead";
        entityId = row.id as string;
        result = { created: true, leadId: entityId, status: row.status };
        await client.query(
          "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
          "VALUES ($1,$2,'lead',$3,'integration.lead_captured',$4::jsonb)",
          [webhook.organization_id, webhook.created_by_user_id, entityId, JSON.stringify({
            integrationId: webhook.id, integrationEventId, source: row.source,
          })],
        );
        await enqueueAutomationEvent(client, {
          organizationId: webhook.organization_id,
          actorUserId: webhook.created_by_user_id,
          eventType: "lead.created",
          leadId: entityId,
          payload: {
            status: row.status,
            source: row.source,
            hasCompany: Boolean(row.company_name),
            ownerUserId: row.owner_user_id,
          },
        });
      }
    } else {
      const value = payload as z.infer<typeof telephonySchema>;
      const lead = await client.query(
        "SELECT id,owner_user_id FROM leads WHERE id=$1 AND organization_id=$2",
        [value.leadId, webhook.organization_id],
      );
      if (!lead.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ error: { code: "LEAD_NOT_FOUND", message: "The telephony event refers to a lead outside this organization or one that no longer exists." } });
        return;
      }
      const subject = (value.direction === "inbound" ? "Inbound" : "Outbound") + " call";
      const activity = await client.query(
        "INSERT INTO activities(organization_id,kind,subject,body,owner_user_id,created_by_user_id,lead_id) " +
        "VALUES ($1,'call',$2,$3,$4,$5,$6) RETURNING id",
        [
          webhook.organization_id, subject, value.summary ?? null, lead.rows[0].owner_user_id,
          webhook.created_by_user_id, value.leadId,
        ],
      );
      entityType = "activity";
      entityId = activity.rows[0].id as string;
      result = { created: true, activityId: entityId, leadId: value.leadId, kind: "call" };
      await client.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES ($1,$2,'activity',$3,'integration.call_logged',$4::jsonb)",
        [webhook.organization_id, webhook.created_by_user_id, entityId, JSON.stringify({
          integrationId: webhook.id, integrationEventId, leadId: value.leadId, direction: value.direction,
        })],
      );
    }

    await client.query(
      "UPDATE crm_integration_events SET status=$3,entity_type=$4,entity_id=$5,result=$6::jsonb,processed_at=now() WHERE id=$1 AND organization_id=$2",
      [integrationEventId, webhook.organization_id, status, entityType, entityId, JSON.stringify(result)],
    );
    await client.query(
      "UPDATE crm_webhook_integrations SET last_received_at=now() WHERE id=$1 AND organization_id=$2",
      [webhook.id, webhook.organization_id],
    );
    await client.query("COMMIT");
    response.status(201).json({ duplicate: false, eventId: integrationEventId, data: result });
  } catch (error) {
    await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

export const integrationsRouter = Router();
integrationsRouter.use(requireAuth, requireRoles(...managerRoles));

integrationsRouter.get("/webhooks", async (request, response, next) => {
  try {
    const rows = await pool.query(
      "SELECT id,name,integration_kind,is_enabled,version,last_received_at,created_at " +
      "FROM crm_webhook_integrations WHERE organization_id=$1 ORDER BY created_at DESC,id DESC",
      [request.auth!.organizationId],
    );
    response.json({ data: rows.rows.map(webhookDto) });
  } catch (error) { next(error); }
});

integrationsRouter.post("/webhooks", async (request, response, next) => {
  const parsed = webhookCreateSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide a name and a supported lead_capture or telephony webhook kind.");
    return;
  }
  const token = randomBytes(32).toString("base64url");
  try {
    const created = await pool.query(
      "INSERT INTO crm_webhook_integrations(organization_id,created_by_user_id,name,integration_kind,token_hash) " +
      "VALUES ($1,$2,$3,$4,$5) RETURNING id,name,integration_kind,is_enabled,version,last_received_at,created_at",
      [
        request.auth!.organizationId, request.auth!.userId, parsed.data.name,
        parsed.data.kind, sha256(token),
      ],
    );
    response.status(201).json({
      data: webhookDto(created.rows[0]),
      secret: token,
      secretNotice: "Copy this key now. It is shown only once and cannot be retrieved later.",
    });
  } catch (error) { next(error); }
});

integrationsRouter.patch("/webhooks/:webhookId", async (request, response, next) => {
  if (!uuid.safeParse(request.params.webhookId).success) {
    validationError(response, "Provide a valid webhook integration ID.");
    return;
  }
  const parsed = webhookPatchSchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide the current version and a boolean isEnabled value.");
    return;
  }
  try {
    const updated = await pool.query(
      "UPDATE crm_webhook_integrations SET is_enabled=$4,version=version+1,updated_at=now() " +
      "WHERE id=$1 AND organization_id=$2 AND version=$3 RETURNING id,name,integration_kind,is_enabled,version,last_received_at,created_at",
      [request.params.webhookId, request.auth!.organizationId, parsed.data.expectedVersion, parsed.data.isEnabled],
    );
    if (!updated.rowCount) {
      const current = await pool.query(
        "SELECT version FROM crm_webhook_integrations WHERE id=$1 AND organization_id=$2",
        [request.params.webhookId, request.auth!.organizationId],
      );
      if (!current.rowCount) {
        response.status(404).json({ error: { code: "WEBHOOK_NOT_FOUND", message: "Webhook integration was not found." } });
      } else {
        response.status(409).json({ error: { code: "WEBHOOK_VERSION_CONFLICT", message: "Reload this integration before changing it." }, currentVersion: current.rows[0].version });
      }
      return;
    }
    await pool.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
      "VALUES ($1,$2,'integration',$3,'integration.webhook_updated',$4::jsonb)",
      [request.auth!.organizationId, request.auth!.userId, request.params.webhookId, JSON.stringify({
        isEnabled: parsed.data.isEnabled, version: updated.rows[0].version,
      })],
    );
    response.json({ data: webhookDto(updated.rows[0]) });
  } catch (error) { next(error); }
});

integrationsRouter.post("/deliveries", async (request, response, next) => {
  const idempotencyKey = request.get("idempotency-key");
  if (!idempotencyKey || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    validationError(response, "Provide an Idempotency-Key header containing 8–128 safe characters.");
    return;
  }
  const parsed = deliverySchema.safeParse(request.body);
  if (!parsed.success) {
    validationError(response, "Provide a valid email or calendar sandbox delivery payload.");
    return;
  }

  const payload = parsed.data;
  const payloadJson = JSON.stringify(payload);
  const payloadHash = sha256(payloadJson);
  try {
    const inserted = await pool.query(
      "INSERT INTO crm_integration_deliveries(organization_id,requested_by_user_id,channel,idempotency_key,payload,payload_hash) " +
      "VALUES ($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT (organization_id,idempotency_key) DO NOTHING RETURNING *",
      [
        request.auth!.organizationId, request.auth!.userId, payload.channel,
        idempotencyKey, payloadJson, payloadHash,
      ],
    );
    let row = inserted.rows[0];
    let duplicate = false;
    if (!inserted.rowCount) {
      const existing = await pool.query(
        "SELECT * FROM crm_integration_deliveries WHERE organization_id=$1 AND idempotency_key=$2",
        [request.auth!.organizationId, idempotencyKey],
      );
      row = existing.rows[0];
      if (row.payload_hash !== payloadHash) {
        response.status(409).json({ error: { code: "IDEMPOTENCY_KEY_REUSED", message: "This idempotency key was already used with a different payload." } });
        return;
      }
      duplicate = true;
    } else {
      await pool.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES ($1,$2,'integration_delivery',$3,'integration.delivery_queued',$4::jsonb)",
        [request.auth!.organizationId, request.auth!.userId, row.id, JSON.stringify({
          channel: payload.channel, provider: "sandbox", idempotencyKey,
        })],
      );
    }
    response.status(duplicate ? 200 : 202).json({ duplicate, data: deliveryDto(row) });
  } catch (error) { next(error); }
});

integrationsRouter.get("/deliveries", async (request, response, next) => {
  try {
    const page = Math.max(1, Number.parseInt(String(request.query.page ?? "1"), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(request.query.pageSize ?? "25"), 10) || 25));
    const count = await pool.query(
      "SELECT count(*)::int AS total FROM crm_integration_deliveries WHERE organization_id=$1",
      [request.auth!.organizationId],
    );
    const rows = await pool.query(
      "SELECT * FROM crm_integration_deliveries WHERE organization_id=$1 " +
      "ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3",
      [request.auth!.organizationId, pageSize, (page - 1) * pageSize],
    );
    response.json({
      data: rows.rows.map(deliveryDto),
      meta: { page, pageSize, total: count.rows[0].total },
    });
  } catch (error) { next(error); }
});
