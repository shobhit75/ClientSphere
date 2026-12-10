import { pool } from "../db/pool";

type ClaimedDelivery = {
  id: string;
  organization_id: string;
  requested_by_user_id: string;
  channel: "email" | "calendar";
  payload: Record<string, unknown>;
  attempt_number: number;
};

const MAX_BATCH_SIZE = 25;

/**
 * The first provider adapter is intentionally a sandbox. It never opens a
 * network connection or sends mail/invitations; it records a deterministic
 * simulated acceptance so integrations can be tested without real recipients.
 */
function deliverToSandbox(job: ClaimedDelivery): Record<string, unknown> {
  return {
    provider: "sandbox",
    simulated: true,
    channel: job.channel,
    sandboxReference: "sandbox-" + job.id,
    acceptedAt: new Date().toISOString(),
    message: job.channel === "email"
      ? "Email accepted by the local sandbox; no message was sent."
      : "Calendar event accepted by the local sandbox; no invitation was sent.",
  };
}

async function claimDelivery(): Promise<ClaimedDelivery | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE crm_integration_deliveries SET status='failed',locked_at=NULL,finished_at=now(), " +
      "last_error=COALESCE(last_error,'Sandbox worker lease expired after the final attempt.') " +
      "WHERE status='running' AND attempt_count >= 3 AND locked_at < now() - interval '5 minutes'",
    );
    const selected = await client.query(
      "SELECT id,organization_id,requested_by_user_id,channel,payload,attempt_count + 1 AS attempt_number " +
      "FROM crm_integration_deliveries " +
      "WHERE (status='queued' OR (status='running' AND locked_at < now() - interval '5 minutes')) " +
      "AND attempt_count < 3 ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1",
    );
    if (!selected.rowCount) {
      await client.query("COMMIT");
      return null;
    }
    const row = selected.rows[0];
    await client.query(
      "UPDATE crm_integration_deliveries SET status='running',attempt_count=attempt_count+1, " +
      "locked_at=now(),started_at=COALESCE(started_at,now()),last_error=NULL " +
      "WHERE id=$1 AND organization_id=$2",
      [row.id, row.organization_id],
    );
    await client.query("COMMIT");
    return row as ClaimedDelivery;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function processDelivery(job: ClaimedDelivery): Promise<void> {
  const result = deliverToSandbox(job);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE crm_integration_deliveries SET status='succeeded',locked_at=NULL,finished_at=now(), " +
      "result=$3::jsonb,last_error=NULL WHERE id=$1 AND organization_id=$2 AND status='running' RETURNING id",
      [job.id, job.organization_id, JSON.stringify(result)],
    );
    if (updated.rowCount) {
      await client.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES ($1,$2,'integration_delivery',$3,'integration.sandbox_delivery_succeeded',$4::jsonb)",
        [job.organization_id, job.requested_by_user_id, job.id, JSON.stringify({
          provider: "sandbox", channel: job.channel, simulated: true,
        })],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    const message = error instanceof Error ? error.message : "Unknown sandbox delivery failure.";
    await pool.query(
      "UPDATE crm_integration_deliveries SET status=CASE WHEN attempt_count >= 3 THEN 'failed' ELSE 'queued' END, " +
      "locked_at=NULL,last_error=left($2,1000),finished_at=CASE WHEN attempt_count >= 3 THEN now() ELSE NULL END " +
      "WHERE id=$1 AND status='running'",
      [job.id, message],
    );
  } finally {
    client.release();
  }
}

/** Process sandbox outbox work with SKIP LOCKED coordination across API replicas. */
export async function runIntegrationWorkerBatch(limit = 10): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, Math.trunc(limit)));
  let processed = 0;
  for (let index = 0; index < boundedLimit; index += 1) {
    const job = await claimDelivery();
    if (!job) break;
    await processDelivery(job);
    processed += 1;
  }
  return processed;
}
