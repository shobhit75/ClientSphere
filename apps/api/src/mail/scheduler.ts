import { env } from "../config/env";
import { pool } from "../db/pool";
import { decryptSecret, parseMailKey } from "./crypto";
import { nextOccurrence, retryDelayMs, type Recurrence } from "./recurrence";
import { createMailTransport, renderHtml } from "./transport";

/** A claimed schedule stuck in "processing" longer than this is assumed to belong to a crashed worker. */
const LOCK_TIMEOUT_MINUTES = 10;

interface ClaimedSchedule {
  id: string;
  organization_id: string;
  owner_user_id: string;
  subject: string;
  body: string;
  recipients: string[];
  recurrence: Recurrence;
  recurrence_ends_at: Date | null;
  anchor_at: Date;
  next_run_at: Date;
  attempts: number;
}

export interface RunSummary { claimed: number; sent: number; failed: number; }

export function mailKey(): Buffer | null {
  return env.MAIL_ENCRYPTION_KEY ? parseMailKey(env.MAIL_ENCRYPTION_KEY) : null;
}

/**
 * Claims due schedules with FOR UPDATE SKIP LOCKED so several API replicas (or the cron endpoint
 * and the in-process timer) never send the same schedule twice concurrently. Delivery is
 * at-least-once: a crash between SMTP acceptance and the status update re-sends after the lock expires.
 */
async function claimDue(limit: number): Promise<ClaimedSchedule[]> {
  const result = await pool.query(
    `UPDATE mail_schedules SET status = 'processing', locked_at = now(), updated_at = now()
     WHERE id IN (
       SELECT id FROM mail_schedules
       WHERE (status = 'scheduled' AND next_run_at <= now())
          OR (status = 'processing' AND locked_at < now() - make_interval(mins => $2))
       ORDER BY next_run_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, organization_id, owner_user_id, subject, body, recipients, recurrence,
               recurrence_ends_at, anchor_at, next_run_at, attempts`,
    [limit, LOCK_TIMEOUT_MINUTES]
  );
  return result.rows as ClaimedSchedule[];
}

async function deliver(schedule: ClaimedSchedule): Promise<{ messageId: string }> {
  const key = mailKey();
  if (!key) throw new Error("Mail encryption key is not configured on the server.");
  const account = await pool.query(
    "SELECT smtp_email, encrypted_app_password FROM mail_accounts WHERE organization_id = $1 AND user_id = $2",
    [schedule.organization_id, schedule.owner_user_id]
  );
  if (!account.rowCount) throw new Error("The schedule owner has not connected a Gmail account.");
  const { smtp_email: email, encrypted_app_password: encrypted } = account.rows[0];
  const transport = createMailTransport({ email, appPassword: decryptSecret(encrypted, key) });
  return transport.send({
    from: email,
    to: schedule.recipients,
    subject: schedule.subject,
    text: schedule.body,
    html: renderHtml(schedule.body),
  });
}

async function settle(schedule: ClaimedSchedule): Promise<"sent" | "failed"> {
  try {
    const { messageId } = await deliver(schedule);
    await pool.query(
      "INSERT INTO mail_send_log (schedule_id, organization_id, outcome, message_id) VALUES ($1,$2,'sent',$3)",
      [schedule.id, schedule.organization_id, messageId]
    );
    const next = nextOccurrence(schedule.anchor_at, schedule.recurrence, new Date(), schedule.recurrence_ends_at);
    await pool.query(
      `UPDATE mail_schedules
       SET status = $2::varchar, next_run_at = COALESCE($3::timestamptz, next_run_at), attempts = 0, last_error = NULL,
           last_sent_at = now(), locked_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'processing'`,
      [schedule.id, next ? "scheduled" : "completed", next]
    );
    return "sent";
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    const attempts = schedule.attempts + 1;
    const exhausted = attempts >= env.MAIL_MAX_ATTEMPTS;
    await pool.query(
      "INSERT INTO mail_send_log (schedule_id, organization_id, outcome, error) VALUES ($1,$2,'failed',$3)",
      [schedule.id, schedule.organization_id, message]
    );
    await pool.query(
      `UPDATE mail_schedules
       SET status = $2::varchar, attempts = $3, last_error = $4, locked_at = NULL, updated_at = now(),
           next_run_at = CASE WHEN $2::varchar = 'scheduled' THEN now() + ($5 * interval '1 millisecond') ELSE next_run_at END
       WHERE id = $1 AND status = 'processing'`,
      [schedule.id, exhausted ? "failed" : "scheduled", attempts, message, retryDelayMs(attempts)]
    );
    return "failed";
  }
}

let running = false;

export async function runDueSchedules(limit = 20): Promise<RunSummary> {
  if (running) return { claimed: 0, sent: 0, failed: 0 };
  running = true;
  try {
    const claimed = await claimDue(limit);
    const summary: RunSummary = { claimed: claimed.length, sent: 0, failed: 0 };
    for (const schedule of claimed) {
      const outcome = await settle(schedule);
      summary[outcome] += 1;
    }
    return summary;
  } finally {
    running = false;
  }
}

let timer: NodeJS.Timeout | null = null;

export function startMailScheduler(): void {
  if (timer) return;
  const tick = () => runDueSchedules().catch((error) => console.error("Mail scheduler tick failed", error));
  timer = setInterval(tick, env.MAIL_SCHEDULER_INTERVAL_SECONDS * 1000);
  timer.unref();
  console.log("Mail automation scheduler started (every " + env.MAIL_SCHEDULER_INTERVAL_SECONDS + "s).");
}

export function stopMailScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
