import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { createHmac, randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { runIntegrationWorkerBatch } from "../src/services/integrations";

const suffix = randomUUID();
const password = "Integration-test-" + suffix + "-strong";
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


function postWebhook(
  webhookId: string,
  secret: string,
  eventId: string,
  payload: Record<string, unknown>,
  options: { timestamp?: number; signatureOverride?: string } = {},
) {
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = options.signatureOverride ?? "sha256=" + createHmac("sha256", secret)
    .update(timestamp + "." + JSON.stringify(payload))
    .digest("hex");
  return request(app).post("/api/v1/integrations/inbound/" + webhookId + "/events")
    .set({
      "x-integration-key": secret,
      "x-provider-event-id": eventId,
      "x-webhook-timestamp": timestamp,
      "x-webhook-signature": signature,
    })
    .send(payload);
}

before(async () => {
  const org = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Integration organization " + suffix, "integration-org-" + suffix],
  );
  organizationId = org.rows[0].id as string;
  const foreign = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Foreign integration organization " + suffix, "foreign-integration-org-" + suffix],
  );
  foreignOrganizationId = foreign.rows[0].id as string;

  managerId = await createUser("integration-manager-" + suffix + "@example.test", "Integration Manager", "sales_manager", organizationId);
  repId = await createUser("integration-rep-" + suffix + "@example.test", "Integration Rep", "sales_rep", organizationId);
  foreignManagerId = await createUser("foreign-integration-manager-" + suffix + "@example.test", "Foreign Manager", "sales_manager", foreignOrganizationId);

  managerCookie = await loginCookie("integration-manager-" + suffix + "@example.test", organizationId);
  repCookie = await loginCookie("integration-rep-" + suffix + "@example.test", organizationId);
  foreignCookie = await loginCookie("foreign-integration-manager-" + suffix + "@example.test", foreignOrganizationId);
});

after(async () => {
  if (foreignOrganizationId) await pool.query("DELETE FROM organizations WHERE id=$1", [foreignOrganizationId]);
  if (organizationId) await pool.query("DELETE FROM organizations WHERE id=$1", [organizationId]);
  for (const id of [managerId, repId, foreignManagerId]) {
    if (id) await pool.query("DELETE FROM users WHERE id=$1", [id]);
  }
  await pool.end();
});

test("inbound lead/telephony webhooks and email/calendar sandbox outbox are secure, tenant-scoped and idempotent", async () => {
  const anonymous = await request(app).get("/api/v1/integrations/webhooks");
  assert.equal(anonymous.status, 401);

  const repCreate = await request(app).post("/api/v1/integrations/webhooks")
    .set("Cookie", repCookie).send({ name: "Rep cannot create", kind: "lead_capture" });
  assert.equal(repCreate.status, 403);

  const leadWebhook = await request(app).post("/api/v1/integrations/webhooks")
    .set("Cookie", managerCookie)
    .send({ name: "Website lead form " + suffix, kind: "lead_capture" });
  assert.equal(leadWebhook.status, 201, JSON.stringify(leadWebhook.body));
  const leadWebhookId = leadWebhook.body.data.id as string;
  const leadSecret = leadWebhook.body.secret as string;
  assert.equal(typeof leadSecret, "string");
  assert.ok(leadSecret.length >= 40);

  const invalidKey = await request(app).post("/api/v1/integrations/inbound/" + leadWebhookId + "/events")
    .set("x-integration-key", "incorrect")
    .set("x-provider-event-id", "invalid-" + suffix)
    .send({ firstName: "Asha", lastName: "Sharma" });
  assert.equal(invalidKey.status, 401);

  const eventId = "website-form-" + suffix;
  const capturedPayload = {
    firstName: "Asha", lastName: "Sharma", email: "asha-" + suffix + "@example.test",
    companyName: "Northwind", jobTitle: "Buyer", source: "website",
  };
  const captured = await postWebhook(leadWebhookId, leadSecret, eventId, capturedPayload);
  assert.equal(captured.status, 201, JSON.stringify(captured.body));
  assert.equal(captured.body.data.created, true);

  const badSignature = await postWebhook(
    leadWebhookId, leadSecret, "bad-signature-" + suffix, capturedPayload,
    { signatureOverride: "sha256=" + "0".repeat(64) },
  );
  assert.equal(badSignature.status, 401);
  assert.equal(badSignature.body.error.code, "INVALID_WEBHOOK_SIGNATURE");

  const staleSignature = await postWebhook(
    leadWebhookId, leadSecret, "stale-signature-" + suffix, capturedPayload,
    { timestamp: Math.floor(Date.now() / 1000) - 301 },
  );
  assert.equal(staleSignature.status, 401);
  assert.equal(staleSignature.body.error.code, "INVALID_WEBHOOK_SIGNATURE");
  const capturedLeadId = captured.body.data.leadId as string;

  const replay = await postWebhook(leadWebhookId, leadSecret, eventId, capturedPayload);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.duplicate, true);
  assert.equal(replay.body.data.leadId, capturedLeadId);

  const duplicatePayload = {
    firstName: "Asha", lastName: "Sharma", email: "ASHA-" + suffix + "@EXAMPLE.TEST",
    companyName: "Northwind", source: "website",
  };
  const duplicateLead = await postWebhook(leadWebhookId, leadSecret, "second-form-" + suffix, duplicatePayload);
  assert.equal(duplicateLead.status, 201);
  assert.equal(duplicateLead.body.data.created, false);
  assert.equal(duplicateLead.body.data.reason, "duplicate_email");
  const leadCount = await pool.query(
    "SELECT count(*)::int AS total FROM leads WHERE organization_id=$1 AND normalized_email=$2",
    [organizationId, "asha-" + suffix + "@example.test"],
  );
  assert.equal(leadCount.rows[0].total, 1);

  const telephonyWebhook = await request(app).post("/api/v1/integrations/webhooks")
    .set("Cookie", managerCookie)
    .send({ name: "Sandbox telephony " + suffix, kind: "telephony" });
  assert.equal(telephonyWebhook.status, 201);
  const telephonyWebhookId = telephonyWebhook.body.data.id as string;
  const telephonySecret = telephonyWebhook.body.secret as string;

  const callPayload = {
    eventType: "call.completed", leadId: capturedLeadId,
    direction: "inbound", summary: "Asked about product pricing.",
  };
  const call = await postWebhook(telephonyWebhookId, telephonySecret, "call-" + suffix, callPayload);
  assert.equal(call.status, 201, JSON.stringify(call.body));
  assert.equal(call.body.data.kind, "call");
  const callReplay = await postWebhook(telephonyWebhookId, telephonySecret, "call-" + suffix, callPayload);
  assert.equal(callReplay.status, 200);
  assert.equal(callReplay.body.duplicate, true);
  const callCount = await pool.query(
    "SELECT count(*)::int AS total FROM activities WHERE organization_id=$1 AND lead_id=$2 AND kind='call'",
    [organizationId, capturedLeadId],
  );
  assert.equal(callCount.rows[0].total, 1);

  const emailKey = "email-delivery-" + suffix;
  const emailPayload = {
    channel: "email", to: "buyer@example.test", subject: "Thanks for your interest",
    text: "A sandbox-only follow-up message.",
  };
  const emailJob = await request(app).post("/api/v1/integrations/deliveries")
    .set("Cookie", managerCookie).set("Idempotency-Key", emailKey).send(emailPayload);
  assert.equal(emailJob.status, 202, JSON.stringify(emailJob.body));
  const emailJobId = emailJob.body.data.id as string;
  const emailRetry = await request(app).post("/api/v1/integrations/deliveries")
    .set("Cookie", managerCookie).set("Idempotency-Key", emailKey).send(emailPayload);
  assert.equal(emailRetry.status, 200);
  assert.equal(emailRetry.body.duplicate, true);
  assert.equal(emailRetry.body.data.id, emailJobId);

  const idempotencyConflict = await request(app).post("/api/v1/integrations/deliveries")
    .set("Cookie", managerCookie).set("Idempotency-Key", emailKey)
    .send({ ...emailPayload, subject: "Different message" });
  assert.equal(idempotencyConflict.status, 409);
  assert.equal(idempotencyConflict.body.error.code, "IDEMPOTENCY_KEY_REUSED");

  const startsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const endsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const calendarJob = await request(app).post("/api/v1/integrations/deliveries")
    .set("Cookie", managerCookie).set("Idempotency-Key", "calendar-delivery-" + suffix)
    .send({
      channel: "calendar", title: "Discovery call", description: "Sandbox calendar event",
      startsAt, endsAt, attendees: ["buyer@example.test"],
    });
  assert.equal(calendarJob.status, 202, JSON.stringify(calendarJob.body));

  const beforeWorker = await request(app).get("/api/v1/integrations/deliveries").set("Cookie", managerCookie);
  assert.equal(beforeWorker.status, 200);
  assert.ok(beforeWorker.body.data.some((item: { id: string; status: string }) => item.id === emailJobId && item.status === "queued"));

  const processed = await runIntegrationWorkerBatch(10);
  assert.equal(processed, 2);

  const history = await request(app).get("/api/v1/integrations/deliveries").set("Cookie", managerCookie);
  const emailResult = history.body.data.find((item: { id: string }) => item.id === emailJobId);
  const calendarResult = history.body.data.find((item: { id: string }) => item.id === calendarJob.body.data.id);
  assert.equal(emailResult.status, "succeeded");
  assert.equal(emailResult.result.provider, "sandbox");
  assert.equal(emailResult.result.simulated, true);
  assert.equal(calendarResult.status, "succeeded");
  assert.equal(calendarResult.result.simulated, true);

  const foreignWebhooks = await request(app).get("/api/v1/integrations/webhooks").set("Cookie", foreignCookie);
  const foreignDeliveries = await request(app).get("/api/v1/integrations/deliveries").set("Cookie", foreignCookie);
  assert.equal(foreignWebhooks.status, 200);
  assert.equal(foreignWebhooks.body.data.length, 0);
  assert.equal(foreignDeliveries.status, 200);
  assert.equal(foreignDeliveries.body.data.length, 0);

  const disabled = await request(app).patch("/api/v1/integrations/webhooks/" + leadWebhookId)
    .set("Cookie", managerCookie).send({ expectedVersion: 1, isEnabled: false });
  assert.equal(disabled.status, 200);
  const disabledEvent = await postWebhook(
    leadWebhookId, leadSecret, "after-disable-" + suffix,
    { firstName: "Disabled", lastName: "Lead" },
  );
  assert.equal(disabledEvent.status, 401);
});
