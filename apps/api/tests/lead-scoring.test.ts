import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const password = "Lead-score-" + suffix + "-secret";
const manager = { id: "", email: "score-manager-" + suffix + "@example.test", cookie: "" };
const representative = { id: "", email: "score-rep-" + suffix + "@example.test", cookie: "" };
let organizationId = "";
let foreignOrganizationId = "";
let leadId = "";
let foreignLeadId = "";
let mockServer: Server | undefined;
let originalServiceUrl: string | undefined;
let originalServiceToken: string | undefined;

async function login(email: string, organizationId: string): Promise<string> {
  const result = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const cookieHeader = result.headers["set-cookie"];
  assert.ok(cookieHeader);
  return (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];
}

before(async () => {
  const org = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Lead scoring " + suffix, "lead-score-" + suffix],
  );
  organizationId = org.rows[0].id;
  const foreignOrg = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Foreign scoring " + suffix, "foreign-score-" + suffix],
  );
  foreignOrganizationId = foreignOrg.rows[0].id;

  for (const [account, role] of [[manager, "sales_manager"], [representative, "sales_rep"]] as const) {
    const hash = await bcrypt.hash(password, 4);
    const user = await pool.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
      [account.email, role, hash],
    );
    account.id = user.rows[0].id;
    await pool.query(
      "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
      [organizationId, account.id, role],
    );
  }

  // The same manager is intentionally a member of a second tenant. A session
  // for tenant A must still not discover or score a tenant B lead.
  await pool.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager')",
    [foreignOrganizationId, manager.id],
  );

  manager.cookie = await login(manager.email, organizationId);
  representative.cookie = await login(representative.email, organizationId);

  const localLead = await pool.query(
    `INSERT INTO leads(
       organization_id,first_name,last_name,email,normalized_email,company_name,job_title,
       source,status,owner_user_id,created_by_user_id,created_at
     )
     VALUES ($1,'Asha','Sharma',$2,$2,'Northwind','Finance Director',
             'referral','qualified',$3,$3,now()-interval '3 days')
     RETURNING id`,
    [organizationId, "asha-" + suffix + "@example.test", manager.id],
  );
  leadId = localLead.rows[0].id;

  await pool.query(
    `INSERT INTO activities(
       organization_id,kind,subject,owner_user_id,created_by_user_id,lead_id,created_at
     )
     VALUES ($1,'email','First email',$2,$2,$3,now()-interval '2 days'),
            ($1,'call','Discovery call',$2,$2,$3,now()-interval '1 day')`,
    [organizationId, manager.id, leadId],
  );

  const foreignLead = await pool.query(
    `INSERT INTO leads(
       organization_id,first_name,last_name,source,status,owner_user_id,created_by_user_id
     )
     VALUES ($1,'Foreign','Lead','referral','qualified',$2,$2)
     RETURNING id`,
    [foreignOrganizationId, manager.id],
  );
  foreignLeadId = foreignLead.rows[0].id;
});

after(async () => {
  if (mockServer) {
    await new Promise<void>((resolve, reject) => mockServer!.close((error) => error ? reject(error) : resolve()));
  }
  if (originalServiceUrl === undefined) delete process.env.INTELLIGENCE_SERVICE_URL;
  else process.env.INTELLIGENCE_SERVICE_URL = originalServiceUrl;
  if (originalServiceToken === undefined) delete process.env.INTELLIGENCE_SERVICE_TOKEN;
  else process.env.INTELLIGENCE_SERVICE_TOKEN = originalServiceToken;
  if (foreignOrganizationId) await pool.query("DELETE FROM organizations WHERE id = $1", [foreignOrganizationId]);
  if (organizationId) await pool.query("DELETE FROM organizations WHERE id = $1", [organizationId]);
  for (const account of [manager, representative]) {
    if (account.id) await pool.query("DELETE FROM users WHERE id = $1", [account.id]);
  }
  await pool.end();
});

test("lead scoring derives tenant-safe features, persists score and audit, and enforces lead ownership", async () => {
  originalServiceUrl = process.env.INTELLIGENCE_SERVICE_URL;
  originalServiceToken = process.env.INTELLIGENCE_SERVICE_TOKEN;

  let serviceCallCount = 0;
  let servicePayload: Record<string, unknown> | undefined;
  mockServer = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      serviceCallCount += 1;
      assert.equal(incoming.url, "/v1/leads/score");
      assert.equal(incoming.headers["x-internal-service-token"], "test-score-token");
      servicePayload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const lead = (servicePayload!.leads as Array<Record<string, unknown>>)[0];
      outgoing.writeHead(200, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({
        method: "deterministic_rules",
        scoring_version: "rules-v1",
        limitations: ["Test stub; the real service documents that rules are not a calibrated prediction."],
        results: [{
          lead_id: lead.lead_id,
          score: 91,
          band: "high",
          actionable: true,
          scoring_version: "rules-v1",
          factors: [{
            key: "source",
            label: "Acquisition source",
            points: 30,
            maximum_points: 30,
            reason: "Referral source.",
          }],
        }],
      }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    mockServer!.once("error", reject);
    mockServer!.listen(0, "127.0.0.1", resolve);
  });
  const address = mockServer.address();
  assert.ok(address && typeof address !== "string");
  process.env.INTELLIGENCE_SERVICE_URL = "http://127.0.0.1:" + address.port;
  process.env.INTELLIGENCE_SERVICE_TOKEN = "test-score-token";

  const denied = await request(app)
    .post("/api/v1/leads/" + leadId + "/score")
    .set("Cookie", representative.cookie)
    .send({});
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, "FORBIDDEN");
  assert.equal(serviceCallCount, 0);

  const forged = await request(app)
    .post("/api/v1/leads/" + leadId + "/score")
    .set("Cookie", manager.cookie)
    .send({ activity_count_30d: 999, organization_id: foreignOrganizationId });
  assert.equal(forged.status, 400);
  assert.equal(forged.body.error.code, "SCORING_INPUT_FORBIDDEN");
  assert.equal(serviceCallCount, 0);

  const scored = await request(app)
    .post("/api/v1/leads/" + leadId + "/score")
    .set("Cookie", manager.cookie)
    .send({});
  assert.equal(scored.status, 200, JSON.stringify(scored.body));
  assert.equal(scored.body.data.leadId, leadId);
  assert.equal(scored.body.data.score, 91);
  assert.equal(scored.body.data.band, "high");
  assert.equal(scored.body.data.scoringVersion, "rules-v1");
  assert.equal(scored.body.data.factors[0].maximumPoints, 30);
  assert.equal(serviceCallCount, 1);

  const sentLead = (servicePayload!.leads as Array<Record<string, unknown>>)[0];
  assert.deepEqual(Object.keys(sentLead).sort(), [
    "activity_count_30d", "age_days", "has_company", "has_job_title",
    "has_valid_email", "lead_id", "source", "status",
  ]);
  assert.equal(sentLead.lead_id, leadId);
  assert.equal(sentLead.source, "referral");
  assert.equal(sentLead.status, "qualified");
  assert.equal(sentLead.has_valid_email, true);
  assert.equal(sentLead.has_company, true);
  assert.equal(sentLead.has_job_title, true);
  assert.equal(sentLead.activity_count_30d, 2);
  assert.equal(sentLead.age_days, 3);
  assert.ok(!("email" in sentLead));
  assert.ok(!("organization_id" in sentLead));

  const saved = await pool.query(
    "SELECT score FROM leads WHERE id = $1 AND organization_id = $2",
    [leadId, organizationId],
  );
  assert.equal(Number(saved.rows[0].score), 91);

  const audit = await pool.query(
    "SELECT action, metadata FROM audit_events WHERE organization_id = $1 AND entity_type = 'lead' AND entity_id = $2 AND action = 'lead.scored'",
    [organizationId, leadId],
  );
  assert.equal(audit.rowCount, 1);
  assert.equal(audit.rows[0].metadata.scoringVersion, "rules-v1");
  assert.equal(audit.rows[0].metadata.score, 91);

  const foreign = await request(app)
    .post("/api/v1/leads/" + foreignLeadId + "/score")
    .set("Cookie", manager.cookie)
    .send({});
  assert.equal(foreign.status, 404);
  assert.equal(foreign.body.error.code, "LEAD_NOT_FOUND");
  assert.equal(serviceCallCount, 1);
});
