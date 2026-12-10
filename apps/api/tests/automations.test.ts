import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { runAutomationWorkerBatch } from "../src/services/automations";

const suffix = randomUUID();
const password = "Workflow-test-" + suffix + "-strong";
let organizationId = "";
let foreignOrganizationId = "";
let managerId = "";
let repId = "";
let foreignManagerId = "";
let managerCookie = "";
let repCookie = "";
let foreignCookie = "";

async function createUser(email: string, fullName: string, role: string, orgId: string): Promise<string> {
  const hash = await bcrypt.hash(password, 4);
  const user = await pool.query(
    "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
    [email, fullName, hash],
  );
  const id = user.rows[0].id as string;
  await pool.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
    [orgId, id, role],
  );
  return id;
}

async function loginCookie(email: string, orgId: string): Promise<string> {
  const result = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId: orgId });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const header = result.headers["set-cookie"];
  assert.ok(header);
  return (Array.isArray(header) ? header[0] : header).split(";")[0];
}

async function createLead(cookie: string, email: string, source: string) {
  const result = await request(app).post("/api/v1/leads").set("Cookie", cookie).send({
    firstName: "Workflow",
    lastName: "Lead",
    email,
    companyName: "Automation Test Co",
    source,
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data.id as string;
}

async function createAutomation(body: Record<string, unknown>) {
  const result = await request(app).post("/api/v1/automations").set("Cookie", managerCookie).send(body);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data as { id: string; version: number };
}

before(async () => {
  const org = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Workflow organization " + suffix, "workflow-org-" + suffix],
  );
  organizationId = org.rows[0].id as string;
  const foreign = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Foreign workflow organization " + suffix, "foreign-workflow-org-" + suffix],
  );
  foreignOrganizationId = foreign.rows[0].id as string;

  managerId = await createUser("workflow-manager-" + suffix + "@example.test", "Workflow Manager", "sales_manager", organizationId);
  repId = await createUser("workflow-rep-" + suffix + "@example.test", "Workflow Rep", "sales_rep", organizationId);
  foreignManagerId = await createUser("foreign-workflow-manager-" + suffix + "@example.test", "Foreign Manager", "sales_manager", foreignOrganizationId);

  managerCookie = await loginCookie("workflow-manager-" + suffix + "@example.test", organizationId);
  repCookie = await loginCookie("workflow-rep-" + suffix + "@example.test", organizationId);
  foreignCookie = await loginCookie("foreign-workflow-manager-" + suffix + "@example.test", foreignOrganizationId);
});

after(async () => {
  if (foreignOrganizationId) await pool.query("DELETE FROM organizations WHERE id=$1", [foreignOrganizationId]);
  if (organizationId) await pool.query("DELETE FROM organizations WHERE id=$1", [organizationId]);
  for (const id of [managerId, repId, foreignManagerId]) {
    if (id) await pool.query("DELETE FROM users WHERE id=$1", [id]);
  }
  await pool.end();
});

test("workflow automations are tenant-scoped, retry safely, run allowlisted actions and stop loops", async () => {
  const anonymous = await request(app).get("/api/v1/automations");
  assert.equal(anonymous.status, 401);

  const repCreate = await request(app).post("/api/v1/automations")
    .set("Cookie", repCookie)
    .send({
      name: "Rep cannot create this",
      triggerType: "lead.created",
      action: { type: "create_task", subject: "Unauthorized task" },
    });
  assert.equal(repCreate.status, 403);

  const invalid = await request(app).post("/api/v1/automations")
    .set("Cookie", managerCookie)
    .send({
      name: "Invalid action",
      triggerType: "lead.created",
      action: { type: "send_unapproved_email", destination: "outside@example.test" },
    });
  assert.equal(invalid.status, 400);

  const taskRule = await createAutomation({
    name: "New website lead follow-up " + suffix,
    triggerType: "lead.created",
    conditions: [{ field: "source", operator: "eq", value: "website" }],
    action: { type: "create_task", subject: "Call this new website lead", dueInHours: 24 },
    delaySeconds: 0,
    isEnabled: true,
  });

  const websiteLeadId = await createLead(repCookie, "website-" + suffix + "@example.test", "website");
  const processed = await runAutomationWorkerBatch(10);
  assert.equal(processed, 1);

  const task = await pool.query(
    "SELECT id,owner_user_id,created_by_user_id,lead_id,subject FROM activities WHERE organization_id=$1 AND lead_id=$2 AND kind='task'",
    [organizationId, websiteLeadId],
  );
  assert.equal(task.rowCount, 1);
  assert.equal(task.rows[0].owner_user_id, repId);
  assert.equal(task.rows[0].created_by_user_id, managerId);
  assert.equal(task.rows[0].subject, "Call this new website lead");

  const history = await request(app).get("/api/v1/automations/executions").set("Cookie", managerCookie);
  assert.equal(history.status, 200);
  assert.equal(history.body.data[0].status, "succeeded");
  assert.equal(history.body.data[0].automationId, taskRule.id);

  const foreignRules = await request(app).get("/api/v1/automations").set("Cookie", foreignCookie);
  assert.equal(foreignRules.status, 200);
  assert.equal(foreignRules.body.data.length, 0);
  const foreignHistory = await request(app).get("/api/v1/automations/executions").set("Cookie", foreignCookie);
  assert.equal(foreignHistory.status, 200);
  assert.equal(foreignHistory.body.data.length, 0);

  const delayedRule = await createAutomation({
    name: "Delayed referral action " + suffix,
    triggerType: "lead.created",
    conditions: [{ field: "source", operator: "eq", value: "referral" }],
    action: { type: "create_task", subject: "Delayed referral follow-up", dueInHours: 24 },
    delaySeconds: 600,
    isEnabled: true,
  });
  const delayedLeadId = await createLead(repCookie, "referral-" + suffix + "@example.test", "referral");
  const delayedJob = await pool.query(
    "SELECT x.status,x.run_after FROM automation_executions x JOIN automation_events e ON e.id=x.event_id " +
    "WHERE x.organization_id=$1 AND x.automation_id=$2 AND e.entity_id=$3",
    [organizationId, delayedRule.id, delayedLeadId],
  );
  assert.equal(delayedJob.rows[0].status, "queued");
  assert.ok(new Date(delayedJob.rows[0].run_after).getTime() > Date.now() + 8 * 60_000);

  const qualifiedToContacted = await createAutomation({
    name: "Qualified to contacted " + suffix,
    triggerType: "lead.status_changed",
    conditions: [{ field: "status", operator: "eq", value: "qualified" }],
    action: { type: "set_lead_status", status: "contacted" },
    delaySeconds: 0,
    isEnabled: true,
  });
  const contactedToQualified = await createAutomation({
    name: "Contacted to qualified " + suffix,
    triggerType: "lead.status_changed",
    conditions: [{ field: "status", operator: "eq", value: "contacted" }],
    action: { type: "set_lead_status", status: "qualified" },
    delaySeconds: 0,
    isEnabled: true,
  });
  const cycleLeadId = await createLead(repCookie, "cycle-" + suffix + "@example.test", "manual");
  const changed = await request(app).patch("/api/v1/leads/" + cycleLeadId)
    .set("Cookie", repCookie).send({ status: "qualified" });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.data.status, "qualified");

  await runAutomationWorkerBatch(10);
  const finalLead = await pool.query(
    "SELECT status FROM leads WHERE organization_id=$1 AND id=$2",
    [organizationId, cycleLeadId],
  );
  assert.equal(finalLead.rows[0].status, "qualified");

  const cycleExecutions = await pool.query(
    "SELECT automation_id,status FROM automation_executions WHERE organization_id=$1 AND automation_id = ANY($2::uuid[])",
    [organizationId, [qualifiedToContacted.id, contactedToQualified.id]],
  );
  assert.equal(cycleExecutions.rowCount, 2);
  assert.ok(cycleExecutions.rows.every((row) => row.status === "succeeded"));
  const loopAudit = await pool.query(
    "SELECT count(*)::int AS total FROM audit_events WHERE organization_id=$1 AND action='automation.loop_prevented'",
    [organizationId],
  );
  assert.ok(loopAudit.rows[0].total >= 1);

  const retryRule = await createAutomation({
    name: "Retry boundary " + suffix,
    triggerType: "lead.created",
    conditions: [{ field: "source", operator: "eq", value: "retry-test" }],
    action: { type: "create_task", subject: "Retry this action", dueInHours: 24 },
    delaySeconds: 0,
    isEnabled: true,
  });
  const retryLeadId = await createLead(repCookie, "retry-" + suffix + "@example.test", "retry-test");
  await pool.query(
    "UPDATE automation_executions x SET action_snapshot='{\"type\":\"invalid_action\"}'::jsonb " +
    "FROM automation_events e WHERE x.event_id=e.id AND x.organization_id=$1 AND x.automation_id=$2 AND e.entity_id=$3",
    [organizationId, retryRule.id, retryLeadId],
  );

  await runAutomationWorkerBatch(1);
  let retry = await pool.query(
    "SELECT status,attempt_count,max_attempts,run_after,last_error FROM automation_executions " +
    "WHERE organization_id=$1 AND automation_id=$2",
    [organizationId, retryRule.id],
  );
  assert.equal(retry.rows[0].status, "queued");
  assert.equal(retry.rows[0].attempt_count, 1);
  assert.ok(retry.rows[0].last_error);
  assert.ok(new Date(retry.rows[0].run_after).getTime() > Date.now());

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await pool.query(
      "UPDATE automation_executions SET run_after=now() WHERE organization_id=$1 AND automation_id=$2",
      [organizationId, retryRule.id],
    );
    await runAutomationWorkerBatch(1);
  }
  retry = await pool.query(
    "SELECT status,attempt_count,max_attempts FROM automation_executions WHERE organization_id=$1 AND automation_id=$2",
    [organizationId, retryRule.id],
  );
  assert.equal(retry.rows[0].status, "failed");
  assert.equal(retry.rows[0].attempt_count, 5);
  assert.equal(retry.rows[0].max_attempts, 5);

  const versionConflict = await request(app).patch("/api/v1/automations/" + taskRule.id)
    .set("Cookie", managerCookie)
    .send({ expectedVersion: 1, isEnabled: false });
  assert.equal(versionConflict.status, 200);
  assert.equal(versionConflict.body.data.isEnabled, false);
  const staleUpdate = await request(app).patch("/api/v1/automations/" + taskRule.id)
    .set("Cookie", managerCookie)
    .send({ expectedVersion: 1, isEnabled: true });
  assert.equal(staleUpdate.status, 409);
  assert.equal(staleUpdate.body.error.code, "AUTOMATION_VERSION_CONFLICT");

  const leaked = await request(app).get("/api/v1/automations/" + taskRule.id).set("Cookie", foreignCookie);
  assert.equal(leaked.status, 404);
});
