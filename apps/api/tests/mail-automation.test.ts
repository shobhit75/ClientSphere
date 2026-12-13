import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import "./mail-test-env";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { runDueSchedules } from "../src/mail/scheduler";
import { setMailTransportFactory, type MailMessage } from "../src/mail/transport";

const suffix = randomUUID();
const email = "mail-test-" + suffix + "@example.test";
const otherEmail = "mail-other-" + suffix + "@example.test";
const password = "Test-password-" + suffix + "-long";
let organizationId = "";
let otherOrganizationId = "";
const userIds: string[] = [];
let cookie = "";
let otherCookie = "";
const sent: MailMessage[] = [];
let failSends = false;

async function login(address: string, orgId: string): Promise<string> {
  const response = await request(app).post("/api/v1/auth/login").send({ email: address, password, organizationId: orgId });
  assert.equal(response.status, 200);
  const header = response.headers["set-cookie"];
  return (Array.isArray(header) ? header[0] : header).split(";")[0];
}

before(async () => {
  const hash = await bcrypt.hash(password, 4);
  const org = await pool.query("INSERT INTO organizations(name, slug) VALUES ($1,$2) RETURNING id", ["Mail Org", "mail-" + suffix]);
  organizationId = org.rows[0].id;
  const other = await pool.query("INSERT INTO organizations(name, slug) VALUES ($1,$2) RETURNING id", ["Other Org", "mail-other-" + suffix]);
  otherOrganizationId = other.rows[0].id;
  for (const [address, orgId, role] of [[email, organizationId, "sales_rep"], [otherEmail, otherOrganizationId, "sales_rep"]] as const) {
    const user = await pool.query("INSERT INTO users(email, full_name, password_hash) VALUES ($1,'Mail Tester',$2) RETURNING id", [address, hash]);
    userIds.push(user.rows[0].id);
    await pool.query("INSERT INTO organization_memberships(organization_id, user_id, role) VALUES ($1,$2,$3)", [orgId, user.rows[0].id, role]);
  }
  cookie = await login(email, organizationId);
  otherCookie = await login(otherEmail, otherOrganizationId);
  setMailTransportFactory(() => ({
    async verify() { if (failSends) throw new Error("bad credentials"); },
    async send(message) {
      if (failSends) throw new Error("smtp down");
      sent.push(message);
      return { messageId: "<" + randomUUID() + "@test>" };
    },
  }));
});

after(async () => {
  setMailTransportFactory(null);
  await pool.query("DELETE FROM organizations WHERE id = ANY($1)", [[organizationId, otherOrganizationId]]);
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
  await pool.end();
});

const future = () => new Date(Date.now() + 3_600_000).toISOString();

test("mail endpoints reject anonymous requests and bad cron tokens", async () => {
  assert.equal((await request(app).get("/api/v1/mail-automation/schedules")).status, 401);
  assert.equal((await request(app).post("/api/v1/mail-automation/run-due")).status, 401);
  assert.equal((await request(app).post("/api/v1/mail-automation/run-due").set("x-cron-token", "wrong")).status, 401);
});

test("scheduling requires a connected Gmail account", async () => {
  const response = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Hi", body: "Body", recipients: ["a@example.test"], scheduledAt: future() });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, "NO_MAIL_ACCOUNT");
});

test("app password is encrypted at rest and never returned", async () => {
  const saved = await request(app).put("/api/v1/mail-automation/account").set("Cookie", cookie)
    .send({ email: "sender@gmail.test", appPassword: "abcd efgh ijkl mnop" });
  assert.equal(saved.status, 200);
  assert.ok(!JSON.stringify(saved.body).includes("abcd"));
  const row = await pool.query("SELECT encrypted_app_password FROM mail_accounts WHERE organization_id = $1", [organizationId]);
  assert.ok(row.rows[0].encrypted_app_password.startsWith("v1:"));
  assert.ok(!row.rows[0].encrypted_app_password.includes("abcd"));
  const status = await request(app).get("/api/v1/mail-automation/account").set("Cookie", cookie);
  assert.deepEqual(status.body.data.email, "sender@gmail.test");
  assert.equal(status.body.data.appPassword, undefined);
});

test("schedule validation rejects bad recipients and end dates", async () => {
  const bad = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Hi", body: "Body", recipients: ["not-an-email"], scheduledAt: future() });
  assert.equal(bad.status, 400);
  const badEnd = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Hi", body: "Body", recipients: ["a@example.test"], scheduledAt: future(), recurrence: "daily", recurrenceEndsAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(badEnd.status, 400);
});

test("a due one-off mail is sent once and completed; future mail is untouched", async () => {
  sent.length = 0;
  const due = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Due <b>now</b>", body: "Hello\nthere", recipients: ["A@Example.test", "a@example.test"], scheduledAt: future() });
  assert.equal(due.status, 201);
  assert.deepEqual(due.body.data.recipients, ["a@example.test"]);
  const later = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Later", body: "Later", recipients: ["b@example.test"], scheduledAt: future() });
  await pool.query("UPDATE mail_schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1", [due.body.data.id]);

  const first = await runDueSchedules();
  const second = await runDueSchedules();
  assert.equal(first.sent, 1);
  assert.equal(second.claimed, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, "sender@gmail.test");
  assert.ok(!sent[0].html.includes("<b>now"));

  const list = await request(app).get("/api/v1/mail-automation/schedules").set("Cookie", cookie);
  const byId = Object.fromEntries(list.body.data.map((s: { id: string; status: string }) => [s.id, s.status]));
  assert.equal(byId[due.body.data.id], "completed");
  assert.equal(byId[later.body.data.id], "scheduled");
  const log = await request(app).get("/api/v1/mail-automation/schedules/" + due.body.data.id + "/log").set("Cookie", cookie);
  assert.equal(log.body.data[0].outcome, "sent");
});

test("recurring mail is rescheduled to the next future occurrence", async () => {
  sent.length = 0;
  const created = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Daily", body: "Digest", recipients: ["c@example.test"], scheduledAt: future(), recurrence: "daily" });
  await pool.query("UPDATE mail_schedules SET anchor_at = now() - interval '3 days', next_run_at = now() - interval '1 minute' WHERE id = $1", [created.body.data.id]);
  await runDueSchedules();
  assert.equal(sent.length, 1);
  const row = await pool.query("SELECT status, next_run_at FROM mail_schedules WHERE id = $1", [created.body.data.id]);
  assert.equal(row.rows[0].status, "scheduled");
  assert.ok(new Date(row.rows[0].next_run_at).getTime() > Date.now());
});

test("failures back off, then stop after the attempt limit; retry re-queues", async () => {
  failSends = true;
  const created = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Flaky", body: "x", recipients: ["d@example.test"], scheduledAt: future() });
  const id = created.body.data.id;
  await pool.query("UPDATE mail_schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1", [id]);
  await runDueSchedules();
  let row = (await pool.query("SELECT status, attempts, last_error, next_run_at FROM mail_schedules WHERE id = $1", [id])).rows[0];
  assert.equal(row.status, "scheduled");
  assert.equal(row.attempts, 1);
  assert.ok(new Date(row.next_run_at).getTime() > Date.now());
  await pool.query("UPDATE mail_schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1", [id]);
  await runDueSchedules();
  row = (await pool.query("SELECT status, attempts FROM mail_schedules WHERE id = $1", [id])).rows[0];
  assert.equal(row.status, "failed");
  failSends = false;
  const retried = await request(app).post("/api/v1/mail-automation/schedules/" + id + "/retry").set("Cookie", cookie);
  assert.equal(retried.status, 200);
  assert.equal(retried.body.data.status, "scheduled");
  const cancelled = await request(app).delete("/api/v1/mail-automation/schedules/" + id).set("Cookie", cookie);
  assert.equal(cancelled.body.data.status, "cancelled");
});

test("cron endpoint processes due mail and other organizations cannot see schedules", async () => {
  sent.length = 0;
  const created = await request(app).post("/api/v1/mail-automation/schedules").set("Cookie", cookie)
    .send({ subject: "Cron", body: "x", recipients: ["e@example.test"], scheduledAt: future() });
  await pool.query("UPDATE mail_schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1", [created.body.data.id]);
  const run = await request(app).post("/api/v1/mail-automation/run-due").set("x-cron-token", process.env.MAIL_CRON_TOKEN!);
  assert.equal(run.status, 200);
  assert.equal(run.body.data.sent, 1);

  const foreign = await request(app).get("/api/v1/mail-automation/schedules").set("Cookie", otherCookie);
  assert.deepEqual(foreign.body.data, []);
  const peek = await request(app).delete("/api/v1/mail-automation/schedules/" + created.body.data.id).set("Cookie", otherCookie);
  assert.equal(peek.status, 404);
});
