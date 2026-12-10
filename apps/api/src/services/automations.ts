import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "../db/pool";

const statuses = ["new", "contacted", "qualified", "unqualified", "converted"] as const;
export const triggerTypeSchema = z.enum(["lead.created", "lead.status_changed"]);
export const conditionSchema = z.discriminatedUnion("field", [
  z.object({ field: z.literal("status"), operator: z.enum(["eq", "neq"]), value: z.enum(statuses) }).strict(),
  z.object({ field: z.literal("source"), operator: z.enum(["eq", "neq", "contains"]), value: z.string().trim().min(1).max(80) }).strict(),
  z.object({ field: z.literal("hasCompany"), operator: z.enum(["eq", "neq"]), value: z.boolean() }).strict(),
]);
export const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("create_task"),
    subject: z.string().trim().min(1).max(200),
    body: z.string().max(2000).optional(),
    dueInHours: z.number().int().min(0).max(720).default(24),
  }).strict(),
  z.object({ type: z.literal("set_lead_status"), status: z.enum(statuses) }).strict(),
]);
export const automationDefinitionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  triggerType: triggerTypeSchema,
  conditions: z.array(conditionSchema).max(8).default([]),
  action: actionSchema,
  delaySeconds: z.number().int().min(0).max(86400).default(0),
  isEnabled: z.boolean().default(true),
}).strict();

export type AutomationCondition = z.infer<typeof conditionSchema>;
export type AutomationPayload = {
  status: typeof statuses[number];
  source: string;
  hasCompany: boolean;
  ownerUserId: string;
};
type EventInput = {
  organizationId: string;
  actorUserId: string;
  eventType: z.infer<typeof triggerTypeSchema>;
  leadId: string;
  payload: AutomationPayload;
  causationEventId?: string | null;
  automationPath?: string[];
  depth?: number;
};

const MAX_AUTOMATION_DEPTH = 5;
const MAX_BATCH_SIZE = 25;

function matchesConditions(conditions: AutomationCondition[], payload: AutomationPayload): boolean {
  return conditions.every((condition) => {
    if (condition.field === "status") {
      return condition.operator === "eq" ? payload.status === condition.value : payload.status !== condition.value;
    }
    if (condition.field === "source") {
      if (condition.operator === "eq") return payload.source === condition.value;
      if (condition.operator === "neq") return payload.source !== condition.value;
      return payload.source.toLowerCase().includes(condition.value.toLowerCase());
    }
    return condition.operator === "eq" ? payload.hasCompany === condition.value : payload.hasCompany !== condition.value;
  });
}

/** Persist the source event and matching rule executions in the caller's transaction. */
export async function enqueueAutomationEvent(client: PoolClient, input: EventInput): Promise<void> {
  const automationPath = input.automationPath ?? [];
  const depth = input.depth ?? 0;
  const event = await client.query(
    "INSERT INTO automation_events(organization_id,event_type,entity_type,entity_id,payload,causation_event_id,automation_path,depth) " +
    "VALUES ($1,$2,'lead',$3,$4::jsonb,$5,$6::jsonb,$7) RETURNING id",
    [
      input.organizationId, input.eventType, input.leadId, JSON.stringify(input.payload),
      input.causationEventId ?? null, JSON.stringify(automationPath), Math.min(depth, MAX_AUTOMATION_DEPTH),
    ],
  );
  const eventId = event.rows[0].id as string;
  const rules = await client.query(
    "SELECT id,name,conditions,action_type,action_config,delay_seconds,version,created_by_user_id " +
    "FROM crm_automations WHERE organization_id = $1 AND trigger_type = $2 AND is_enabled = TRUE ORDER BY created_at,id",
    [input.organizationId, input.eventType],
  );

  for (const rule of rules.rows) {
    const parsedConditions = z.array(conditionSchema).max(8).safeParse(rule.conditions);
    if (!parsedConditions.success || !matchesConditions(parsedConditions.data, input.payload)) continue;

    if (depth >= MAX_AUTOMATION_DEPTH || automationPath.includes(rule.id)) {
      await client.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES ($1,$2,'automation',$3,'automation.loop_prevented',$4::jsonb)",
        [input.organizationId, rule.created_by_user_id, rule.id, JSON.stringify({
          eventId, eventType: input.eventType, depth,
          reason: depth >= MAX_AUTOMATION_DEPTH ? "maximum_depth" : "automation_already_in_path",
        })],
      );
      continue;
    }

    const actionSnapshot = { type: rule.action_type, ...(rule.action_config as Record<string, unknown>) };
    await client.query(
      "INSERT INTO automation_executions(organization_id,automation_id,event_id,action_snapshot,run_after) " +
      "VALUES ($1,$2,$3,$4::jsonb,now() + ($5::int * interval '1 second')) " +
      "ON CONFLICT (organization_id,automation_id,event_id) DO NOTHING",
      [input.organizationId, rule.id, eventId, JSON.stringify(actionSnapshot), Number(rule.delay_seconds)],
    );
  }
}

type ClaimedExecution = {
  id: string;
  organization_id: string;
  automation_id: string;
  event_id: string;
  attempt_number: number;
  action_snapshot: unknown;
  payload: AutomationPayload;
  automation_path: string[];
  depth: number;
  entity_id: string;
  created_by_user_id: string;
  is_enabled: boolean;
};

async function claimExecution(): Promise<ClaimedExecution | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE automation_executions SET status='failed',locked_at=NULL,finished_at=now(), " +
      "last_error=COALESCE(last_error,'Worker lease expired after the final attempt.') " +
      "WHERE status='running' AND attempt_count >= max_attempts AND locked_at < now() - interval '5 minutes'",
    );
    const selected = await client.query(
      "SELECT x.id,x.organization_id,x.automation_id,x.event_id,x.attempt_count + 1 AS attempt_number, " +
      "x.action_snapshot,e.payload,e.automation_path,e.depth,e.entity_id,a.created_by_user_id,a.is_enabled " +
      "FROM automation_executions x " +
      "JOIN automation_events e ON e.id=x.event_id AND e.organization_id=x.organization_id " +
      "JOIN crm_automations a ON a.id=x.automation_id AND a.organization_id=x.organization_id " +
      "WHERE x.attempt_count < x.max_attempts AND " +
      "((x.status='queued' AND x.run_after <= now()) OR " +
      "(x.status='running' AND x.locked_at < now() - interval '5 minutes')) " +
      "ORDER BY x.run_after,x.created_at,x.id FOR UPDATE OF x SKIP LOCKED LIMIT 1",
    );
    if (!selected.rowCount) {
      await client.query("COMMIT");
      return null;
    }
    const row = selected.rows[0];
    await client.query(
      "UPDATE automation_executions SET status='running',attempt_count=attempt_count+1, " +
      "locked_at=now(),started_at=COALESCE(started_at,now()),last_error=NULL " +
      "WHERE id=$1 AND organization_id=$2",
      [row.id, row.organization_id],
    );
    await client.query("COMMIT");
    return row as ClaimedExecution;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function runClaimedExecution(job: ClaimedExecution): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query(
      "SELECT status FROM automation_executions WHERE id=$1 AND organization_id=$2 FOR UPDATE",
      [job.id, job.organization_id],
    );
    if (!current.rowCount || current.rows[0].status !== "running") {
      await client.query("ROLLBACK");
      return;
    }
    if (!job.is_enabled) {
      await client.query(
        "UPDATE automation_executions SET status='skipped',locked_at=NULL,finished_at=now(), " +
        "result='{\"reason\":\"automation_disabled_before_execution\"}'::jsonb WHERE id=$1 AND organization_id=$2",
        [job.id, job.organization_id],
      );
      await client.query("COMMIT");
      return;
    }

    const action = actionSchema.parse(job.action_snapshot);
    const lead = await client.query(
      "SELECT id,status,source,company_name,owner_user_id FROM leads WHERE id=$1 AND organization_id=$2 FOR UPDATE",
      [job.entity_id, job.organization_id],
    );
    if (!lead.rowCount) {
      await client.query(
        "UPDATE automation_executions SET status='skipped',locked_at=NULL,finished_at=now(), " +
        "result='{\"reason\":\"lead_no_longer_exists\"}'::jsonb WHERE id=$1 AND organization_id=$2",
        [job.id, job.organization_id],
      );
      await client.query("COMMIT");
      return;
    }

    let result: Record<string, unknown>;
    if (action.type === "create_task") {
      const created = await client.query(
        "INSERT INTO activities(organization_id,kind,subject,body,due_at,owner_user_id,created_by_user_id,lead_id) " +
        "VALUES ($1,'task',$2,$3,now() + ($4::int * interval '1 hour'),$5,$6,$7) RETURNING id",
        [job.organization_id, action.subject, action.body ?? null, action.dueInHours,
          lead.rows[0].owner_user_id, job.created_by_user_id, job.entity_id],
      );
      result = { action: "create_task", activityId: created.rows[0].id, leadId: job.entity_id };
      await client.query(
        "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES ($1,$2,'activity',$3,'automation.task_created',$4::jsonb)",
        [job.organization_id, job.created_by_user_id, created.rows[0].id, JSON.stringify({
          automationId: job.automation_id, executionId: job.id, leadId: job.entity_id,
        })],
      );
    } else {
      const previousStatus = lead.rows[0].status as AutomationPayload["status"];
      if (previousStatus === action.status) {
        result = { action: "set_lead_status", leadId: job.entity_id, changed: false, status: previousStatus };
      } else {
        const updated = await client.query(
          "UPDATE leads SET status=$3,updated_at=now() WHERE id=$1 AND organization_id=$2 " +
          "RETURNING status,source,company_name,owner_user_id",
          [job.entity_id, job.organization_id, action.status],
        );
        result = { action: "set_lead_status", leadId: job.entity_id, changed: true, from: previousStatus, to: updated.rows[0].status };
        await client.query(
          "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
          "VALUES ($1,$2,'lead',$3,'automation.lead_status_updated',$4::jsonb)",
          [job.organization_id, job.created_by_user_id, job.entity_id, JSON.stringify({
            automationId: job.automation_id, executionId: job.id, from: previousStatus, to: action.status,
          })],
        );
        const row = updated.rows[0];
        await enqueueAutomationEvent(client, {
          organizationId: job.organization_id,
          actorUserId: job.created_by_user_id,
          eventType: "lead.status_changed",
          leadId: job.entity_id,
          payload: {
            status: row.status, source: row.source,
            hasCompany: Boolean(row.company_name), ownerUserId: row.owner_user_id,
          },
          causationEventId: job.event_id,
          automationPath: [...job.automation_path, job.automation_id],
          depth: job.depth + 1,
        });
      }
    }

    await client.query(
      "UPDATE automation_executions SET status='succeeded',locked_at=NULL,finished_at=now(), " +
      "result=$3::jsonb,last_error=NULL WHERE id=$1 AND organization_id=$2",
      [job.id, job.organization_id, JSON.stringify(result)],
    );
    await client.query(
      "INSERT INTO audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
      "VALUES ($1,$2,'automation_execution',$3,'automation.execution_succeeded',$4::jsonb)",
      [job.organization_id, job.created_by_user_id, job.id, JSON.stringify({
        automationId: job.automation_id, eventId: job.event_id, attempt: job.attempt_number, result,
      })],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    const attempt = job.attempt_number;
    const backoffSeconds = Math.min(15 * (2 ** Math.max(0, attempt - 1)), 900);
    const message = error instanceof Error ? error.message : "Unknown automation execution failure.";
    await pool.query(
      "UPDATE automation_executions SET status=CASE WHEN attempt_count >= max_attempts THEN 'failed' ELSE 'queued' END, " +
      "locked_at=NULL,run_after=now() + ($2::int * interval '1 second'),last_error=left($3,1000), " +
      "finished_at=CASE WHEN attempt_count >= max_attempts THEN now() ELSE NULL END " +
      "WHERE id=$1 AND status='running'",
      [job.id, backoffSeconds, message],
    );
  } finally {
    client.release();
  }
}

/** Process a bounded number of due jobs; multiple API replicas coordinate with SKIP LOCKED. */
export async function runAutomationWorkerBatch(limit = 10): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, Math.trunc(limit)));
  let processed = 0;
  for (let index = 0; index < boundedLimit; index += 1) {
    const job = await claimExecution();
    if (!job) break;
    await runClaimedExecution(job);
    processed += 1;
  }
  return processed;
}
