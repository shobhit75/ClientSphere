import { timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { pool } from "../db/pool";
import { requireAuth, requireRoles, type AuthContext } from "../middleware/auth";
import { encryptSecret } from "../mail/crypto";
import { createMailTransport } from "../mail/transport";
import { mailKey, runDueSchedules } from "../mail/scheduler";

export const mailAutomationRouter = Router();

const senderRoles = ["crm_admin", "sales_manager", "sales_rep", "marketing"] as const;
const recurrences = ["none", "daily", "weekly", "monthly", "yearly"] as const;
const notConfigured = { error: { code: "MAIL_NOT_CONFIGURED", message: "Mail automation is not configured on this server." } };

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Trigger for external schedulers (cloud cron, GitHub Actions). Authenticated by a shared token, not a user session.
mailAutomationRouter.post("/run-due", async (request, response, next) => {
  try {
    const supplied = request.header("x-cron-token");
    if (!env.MAIL_CRON_TOKEN || !supplied || !safeEqual(supplied, env.MAIL_CRON_TOKEN)) {
      response.status(401).json({ error: { code: "INVALID_CRON_TOKEN", message: "A valid cron token is required." } });
      return;
    }
    response.json({ data: await runDueSchedules() });
  } catch (error) { next(error); }
});

mailAutomationRouter.use(requireAuth);

const accountInput = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  appPassword: z.string().transform((value) => value.replace(/\s+/g, "")).pipe(z.string().min(8).max(64)),
});

mailAutomationRouter.get("/account", async (request, response, next) => {
  try {
    const auth = request.auth!;
    const result = await pool.query(
      "SELECT smtp_email, updated_at FROM mail_accounts WHERE organization_id = $1 AND user_id = $2",
      [auth.organizationId, auth.userId]
    );
    response.json({ data: {
      configured: Boolean(mailKey()),
      connected: Boolean(result.rowCount),
      email: result.rows[0]?.smtp_email ?? null,
      updatedAt: result.rows[0]?.updated_at ?? null,
    } });
  } catch (error) { next(error); }
});

mailAutomationRouter.put("/account", requireRoles(...senderRoles), async (request, response, next) => {
  try {
    const key = mailKey();
    if (!key) { response.status(503).json(notConfigured); return; }
    const parsed = accountInput.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Enter a Gmail address and a 16-character app password." } });
      return;
    }
    const { email, appPassword } = parsed.data;
    try {
      await createMailTransport({ email, appPassword }).verify();
    } catch {
      response.status(422).json({ error: { code: "SMTP_REJECTED", message: "Gmail rejected these credentials. Use an app password with 2-step verification enabled." } });
      return;
    }
    const auth = request.auth!;
    await pool.query(
      `INSERT INTO mail_accounts (organization_id, user_id, smtp_email, encrypted_app_password)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (organization_id, user_id)
       DO UPDATE SET smtp_email = EXCLUDED.smtp_email, encrypted_app_password = EXCLUDED.encrypted_app_password, updated_at = now()`,
      [auth.organizationId, auth.userId, email, encryptSecret(appPassword, key)]
    );
    await audit(auth, auth.userId, "mail_account", "mail_account.connected", { email });
    response.json({ data: { configured: true, connected: true, email } });
  } catch (error) { next(error); }
});

mailAutomationRouter.delete("/account", async (request, response, next) => {
  try {
    const auth = request.auth!;
    await pool.query("DELETE FROM mail_accounts WHERE organization_id = $1 AND user_id = $2", [auth.organizationId, auth.userId]);
    await audit(auth, auth.userId, "mail_account", "mail_account.disconnected", {});
    response.status(204).end();
  } catch (error) { next(error); }
});

const scheduleInput = z.object({
  subject: z.string().trim().min(1).max(255),
  body: z.string().min(1).max(20_000),
  recipients: z.array(z.string().trim().toLowerCase().email().max(255)).min(1).max(50),
  scheduledAt: z.string().datetime({ offset: true }),
  recurrence: z.enum(recurrences).default("none"),
  recurrenceEndsAt: z.string().datetime({ offset: true }).nullable().optional(),
}).superRefine((value, ctx) => {
  if (value.recurrenceEndsAt && value.recurrence === "none") {
    ctx.addIssue({ code: "custom", path: ["recurrenceEndsAt"], message: "An end date needs a recurrence." });
  }
  if (value.recurrenceEndsAt && new Date(value.recurrenceEndsAt) <= new Date(value.scheduledAt)) {
    ctx.addIssue({ code: "custom", path: ["recurrenceEndsAt"], message: "The end date must be after the first send." });
  }
});

const columns = "id, owner_user_id, subject, body, recipients, recurrence, recurrence_ends_at, next_run_at, status, attempts, last_error, last_sent_at, created_at";

function present(row: Record<string, unknown>) {
  return {
    id: row.id, ownerUserId: row.owner_user_id, subject: row.subject, body: row.body,
    recipients: row.recipients, recurrence: row.recurrence, recurrenceEndsAt: row.recurrence_ends_at,
    nextRunAt: row.next_run_at, status: row.status, attempts: Number(row.attempts),
    lastError: row.last_error, lastSentAt: row.last_sent_at, createdAt: row.created_at,
  };
}

function canManage(auth: AuthContext, ownerUserId: string): boolean {
  return auth.role === "crm_admin" || auth.role === "sales_manager" || auth.userId === ownerUserId;
}

async function audit(auth: AuthContext, entityId: string, entityType: string, action: string, metadata: object): Promise<void> {
  await pool.query(
    "INSERT INTO audit_events (organization_id, actor_user_id, entity_type, entity_id, action, metadata) VALUES ($1,$2,$3,$4,$5,$6::jsonb)",
    [auth.organizationId, auth.userId, entityType, entityId, action, JSON.stringify(metadata)]
  );
}

function scheduleId(request: Request): string | null {
  const parsed = z.string().uuid().safeParse(request.params.scheduleId);
  return parsed.success ? parsed.data : null;
}

mailAutomationRouter.get("/schedules", async (request, response, next) => {
  try {
    const auth = request.auth!;
    const all = auth.role === "crm_admin" || auth.role === "sales_manager";
    const result = await pool.query(
      "SELECT " + columns + " FROM mail_schedules WHERE organization_id = $1" + (all ? "" : " AND owner_user_id = $2") + " ORDER BY created_at DESC LIMIT 200",
      all ? [auth.organizationId] : [auth.organizationId, auth.userId]
    );
    response.json({ data: result.rows.map(present) });
  } catch (error) { next(error); }
});

mailAutomationRouter.post("/schedules", requireRoles(...senderRoles), async (request, response, next) => {
  try {
    const parsed = scheduleInput.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the schedule fields and try again.", details: parsed.error.flatten().fieldErrors } });
      return;
    }
    const value = parsed.data;
    const auth = request.auth!;
    const account = await pool.query("SELECT 1 FROM mail_accounts WHERE organization_id = $1 AND user_id = $2", [auth.organizationId, auth.userId]);
    if (!account.rowCount) {
      response.status(409).json({ error: { code: "NO_MAIL_ACCOUNT", message: "Connect your Gmail account before scheduling mail." } });
      return;
    }
    const recipients = [...new Set(value.recipients)];
    const result = await pool.query(
      `INSERT INTO mail_schedules (organization_id, owner_user_id, subject, body, recipients, recurrence, recurrence_ends_at, anchor_at, next_run_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING ` + columns,
      [auth.organizationId, auth.userId, value.subject, value.body, recipients, value.recurrence, value.recurrenceEndsAt ?? null, value.scheduledAt]
    );
    await audit(auth, result.rows[0].id, "mail_schedule", "mail_schedule.created", { recurrence: value.recurrence, recipientCount: recipients.length });
    response.status(201).json({ data: present(result.rows[0]) });
  } catch (error) { next(error); }
});

mailAutomationRouter.get("/schedules/:scheduleId/log", async (request, response, next) => {
  try {
    const id = scheduleId(request);
    const auth = request.auth!;
    if (!id) { response.status(404).json({ error: { code: "SCHEDULE_NOT_FOUND", message: "Schedule was not found." } }); return; }
    const owner = await pool.query("SELECT owner_user_id FROM mail_schedules WHERE id = $1 AND organization_id = $2", [id, auth.organizationId]);
    if (!owner.rowCount || !canManage(auth, owner.rows[0].owner_user_id)) {
      response.status(404).json({ error: { code: "SCHEDULE_NOT_FOUND", message: "Schedule was not found." } });
      return;
    }
    const result = await pool.query(
      "SELECT id, outcome, message_id, error, attempted_at FROM mail_send_log WHERE schedule_id = $1 ORDER BY attempted_at DESC LIMIT 50",
      [id]
    );
    response.json({ data: result.rows.map((row) => ({ id: row.id, outcome: row.outcome, messageId: row.message_id, error: row.error, attemptedAt: row.attempted_at })) });
  } catch (error) { next(error); }
});

// Cancels a pending schedule. Sent history stays available in the log.
mailAutomationRouter.delete("/schedules/:scheduleId", async (request, response, next) => {
  try {
    const id = scheduleId(request);
    const auth = request.auth!;
    const missing = { error: { code: "SCHEDULE_NOT_FOUND", message: "Schedule was not found." } };
    if (!id) { response.status(404).json(missing); return; }
    const found = await pool.query("SELECT owner_user_id FROM mail_schedules WHERE id = $1 AND organization_id = $2", [id, auth.organizationId]);
    if (!found.rowCount || !canManage(auth, found.rows[0].owner_user_id)) { response.status(404).json(missing); return; }
    const result = await pool.query(
      "UPDATE mail_schedules SET status = 'cancelled', locked_at = NULL, updated_at = now() WHERE id = $1 AND organization_id = $2 AND status IN ('scheduled','processing','failed') RETURNING " + columns,
      [id, auth.organizationId]
    );
    if (!result.rowCount) {
      response.status(409).json({ error: { code: "NOT_CANCELLABLE", message: "This schedule has already finished." } });
      return;
    }
    await audit(auth, id, "mail_schedule", "mail_schedule.cancelled", {});
    response.json({ data: present(result.rows[0]) });
  } catch (error) { next(error); }
});

// Puts a failed/scheduled schedule back in line for the next scheduler tick.
mailAutomationRouter.post("/schedules/:scheduleId/retry", async (request, response, next) => {
  try {
    const id = scheduleId(request);
    const auth = request.auth!;
    const missing = { error: { code: "SCHEDULE_NOT_FOUND", message: "Schedule was not found." } };
    if (!id) { response.status(404).json(missing); return; }
    const found = await pool.query("SELECT owner_user_id FROM mail_schedules WHERE id = $1 AND organization_id = $2", [id, auth.organizationId]);
    if (!found.rowCount || !canManage(auth, found.rows[0].owner_user_id)) { response.status(404).json(missing); return; }
    const result = await pool.query(
      "UPDATE mail_schedules SET status = 'scheduled', attempts = 0, next_run_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2 AND status IN ('scheduled','failed') RETURNING " + columns,
      [id, auth.organizationId]
    );
    if (!result.rowCount) {
      response.status(409).json({ error: { code: "NOT_RETRYABLE", message: "Only pending or failed schedules can be retried." } });
      return;
    }
    await audit(auth, id, "mail_schedule", "mail_schedule.retried", {});
    response.json({ data: present(result.rows[0]) });
  } catch (error) { next(error); }
});
