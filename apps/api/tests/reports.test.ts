import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const password = "Sales-report-" + suffix + "-secure";
const accounts = {
  manager: { email: "report-manager-" + suffix + "@example.test", id: "", cookie: "" },
  rep: { email: "report-rep-" + suffix + "@example.test", id: "", cookie: "" },
  teammate: { email: "report-teammate-" + suffix + "@example.test", id: "", cookie: "" },
};
let organizationId = "";
let foreignOrganizationId = "";
let foreignUserId = "";
let openStageId = "";
let wonStageId = "";
let lostStageId = "";
let sharedOpenOpportunityId = "";

async function login(email: string): Promise<string> {
  const response = await request(app).post("/api/v1/auth/login").send({
    email, password, organizationId,
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const setCookie = response.headers["set-cookie"];
  assert.ok(setCookie);
  return (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
}

before(async () => {
  const primary = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Sales reporting " + suffix, "sales-report-" + suffix],
  );
  organizationId = primary.rows[0].id;
  const foreign = await pool.query(
    "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
    ["Foreign reporting " + suffix, "foreign-report-" + suffix],
  );
  foreignOrganizationId = foreign.rows[0].id;

  for (const [key, account] of Object.entries(accounts) as [keyof typeof accounts, typeof accounts.manager][]) {
    const hash = await bcrypt.hash(password, 4);
    const user = await pool.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
      [account.email, "Reporting " + key, hash],
    );
    account.id = user.rows[0].id;
    await pool.query(
      "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
      [organizationId, account.id, key === "manager" ? "sales_manager" : "sales_rep"],
    );
  }

  const foreignHash = await bcrypt.hash(password, 4);
  const foreignUser = await pool.query(
    "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
    ["report-foreign-" + suffix + "@example.test", "Reporting foreign", foreignHash],
  );
  foreignUserId = foreignUser.rows[0].id;
  await pool.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager')",
    [foreignOrganizationId, foreignUserId],
  );

  accounts.manager.cookie = await login(accounts.manager.email);
  accounts.rep.cookie = await login(accounts.rep.email);
  accounts.teammate.cookie = await login(accounts.teammate.email);

  const pipeline = await pool.query(
    "INSERT INTO pipelines(organization_id,name,is_default) VALUES ($1,$2,TRUE) RETURNING id",
    [organizationId, "Main pipeline " + suffix],
  );
  const stages = await pool.query(
    `INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_closed_won,is_closed_lost)
     VALUES ($1,$2,'Qualification',0,30,FALSE,FALSE),
            ($1,$2,'Closed Won',1,100,TRUE,FALSE),
            ($1,$2,'Closed Lost',2,0,FALSE,TRUE)
     RETURNING id,name`,
    [organizationId, pipeline.rows[0].id],
  );
  openStageId = stages.rows.find((row) => row.name === "Qualification")!.id;
  wonStageId = stages.rows.find((row) => row.name === "Closed Won")!.id;
  lostStageId = stages.rows.find((row) => row.name === "Closed Lost")!.id;

  const foreignPipeline = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [foreignOrganizationId, "Foreign pipeline " + suffix],
  );
  const foreignStage = await pool.query(
    `INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability)
     VALUES ($1,$2,'Foreign stage',0,50) RETURNING id`,
    [foreignOrganizationId, foreignPipeline.rows[0].id],
  );

  const ownOpen = await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Own open',10000,'USD',$2,$3,$4) RETURNING id`,
    [organizationId, pipeline.rows[0].id, openStageId, accounts.rep.id],
  );
  const sharedOpen = await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Shared open',4000,'EUR',$2,$3,$4) RETURNING id`,
    [organizationId, pipeline.rows[0].id, openStageId, accounts.teammate.id],
  );
  sharedOpenOpportunityId = sharedOpen.rows[0].id;
  const sharedWon = await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Shared won',6000,'USD',$2,$3,$4) RETURNING id`,
    [organizationId, pipeline.rows[0].id, wonStageId, accounts.teammate.id],
  );
  const unsharedLost = await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Unshared lost',5000,'USD',$2,$3,$4) RETURNING id`,
    [organizationId, pipeline.rows[0].id, lostStageId, accounts.teammate.id],
  );
  await pool.query(
    "INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) VALUES ($1,$2,$3,'collaborator'),($1,$4,$3,'collaborator')",
    [organizationId, sharedOpenOpportunityId, accounts.rep.id, sharedWon.rows[0].id],
  );

  await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Foreign open',900000,'USD',$2,$3,$4)`,
    [foreignOrganizationId, foreignPipeline.rows[0].id, foreignStage.rows[0].id,
      foreignUserId],
  );

  await pool.query(
    `INSERT INTO leads(organization_id,first_name,last_name,status,owner_user_id,created_by_user_id,created_at)
     VALUES ($1,'Own','New','new',$2,$2,now()-interval '1 day'),
            ($1,'Own','Qualified','qualified',$2,$2,now()-interval '2 days'),
            ($1,'Teammate','New','new',$3,$3,now()-interval '1 day')`,
    [organizationId, accounts.rep.id, accounts.teammate.id],
  );

  await pool.query(
    `INSERT INTO activities(organization_id,kind,subject,owner_user_id,created_by_user_id,opportunity_id,completed_at,created_at)
     VALUES ($1,'task','Own completed',$2,$2,$4,now(),now()-interval '1 day'),
            ($1,'task','Own open',$2,$2,$4,NULL,now()-interval '1 day'),
            ($1,'task','Teammate completed',$3,$3,$5,now(),now()-interval '1 day')`,
    [organizationId, accounts.rep.id, accounts.teammate.id, ownOpen.rows[0].id, sharedOpenOpportunityId],
  );

  // Keep fixture IDs explicit so accidental unused records do not hide test failures.
  assert.ok(ownOpen.rows[0].id);
  assert.ok(unsharedLost.rows[0].id);
});

after(async () => {
  if (foreignOrganizationId) await pool.query("DELETE FROM organizations WHERE id = $1", [foreignOrganizationId]);
  if (organizationId) await pool.query("DELETE FROM organizations WHERE id = $1", [organizationId]);
  if (foreignUserId) await pool.query("DELETE FROM users WHERE id = $1", [foreignUserId]);
  for (const account of Object.values(accounts)) {
    if (account.id) await pool.query("DELETE FROM users WHERE id = $1", [account.id]);
  }
  await pool.end();
});

test("sales report requires authentication and validates the requested window", async () => {
  const anonymous = await request(app).get("/api/v1/reports/sales");
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, "UNAUTHENTICATED");

  const invalid = await request(app).get("/api/v1/reports/sales?range=all-time").set("Cookie", accounts.manager.cookie);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, "INVALID_REPORT_RANGE");
});

test("manager report aggregates the organization without combining currencies", async () => {
  const response = await request(app).get("/api/v1/reports/sales?range=30d").set("Cookie", accounts.manager.cookie);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const data = response.body.data;
  assert.equal(data.scope, "organization");
  assert.equal(data.pipeline.openOpportunityCount, 2);
  assert.deepEqual(data.pipeline.openAmountByCurrency.map((row: { currency: string; opportunityCount: number; amount: string }) => ({
    currency: row.currency, opportunityCount: row.opportunityCount, amount: row.amount,
  })), [
    { currency: "EUR", opportunityCount: 1, amount: "4000.00" },
    { currency: "USD", opportunityCount: 1, amount: "10000.00" },
  ]);
  assert.equal(Number(data.pipeline.openAmountByCurrency[0].weightedAmount), 1200);
  assert.equal(Number(data.pipeline.openAmountByCurrency[1].weightedAmount), 3000);
  assert.equal(data.outcomes.wonCount, 1);
  assert.equal(data.outcomes.lostCount, 1);
  assert.equal(data.outcomes.winRatePercent, 50);
  assert.equal(data.leads.createdInWindow, 3);
  assert.equal(data.leads.currentStatusByCreatedCohort.new, 2);
  assert.equal(data.leads.currentStatusByCreatedCohort.qualified, 1);
  assert.equal(data.tasks.createdInWindow, 3);
  assert.equal(data.tasks.completedAmongCreated, 2);
  assert.equal(data.tasks.openAmongCreated, 1);
  assert.equal(data.tasks.completionRatePercent, 66.67);
  assert.ok(data.pipeline.stages.every((stage: { pipeline: string }) => stage.pipeline.startsWith("Main pipeline")));
});

test("representative report includes owned and shared opportunities but only own leads and assigned tasks", async () => {
  const response = await request(app).get("/api/v1/reports/sales").set("Cookie", accounts.rep.cookie);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const data = response.body.data;
  assert.equal(data.scope, "personal_and_shared");
  assert.equal(data.pipeline.openOpportunityCount, 2);
  assert.deepEqual(data.pipeline.openAmountByCurrency.map((row: { currency: string; opportunityCount: number }) => ({
    currency: row.currency, opportunityCount: row.opportunityCount,
  })), [
    { currency: "EUR", opportunityCount: 1 },
    { currency: "USD", opportunityCount: 1 },
  ]);
  assert.equal(data.outcomes.wonCount, 1);
  assert.equal(data.outcomes.lostCount, 0);
  assert.equal(data.outcomes.winRatePercent, 100);
  assert.equal(data.leads.createdInWindow, 2);
  assert.equal(data.tasks.createdInWindow, 2);
  assert.equal(data.tasks.completedAmongCreated, 1);
  assert.ok(!data.pipeline.stages.some((stage: { stage: string }) => stage.stage === "Closed Lost"));
});
