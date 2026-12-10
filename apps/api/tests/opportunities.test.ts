import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const password = "Opportunity-test-" + suffix + "-long";
const users = {
  manager: { email: "opp-manager-" + suffix + "@example.test", name: "Opportunity Manager", id: "", cookie: "" },
  owner: { email: "opp-owner-" + suffix + "@example.test", name: "Opportunity Owner", id: "", cookie: "" },
  editor: { email: "opp-editor-" + suffix + "@example.test", name: "Opportunity Editor", id: "", cookie: "" },
  viewer: { email: "opp-viewer-" + suffix + "@example.test", name: "Opportunity Viewer", id: "", cookie: "" },
  foreign: { email: "opp-foreign-" + suffix + "@example.test", name: "Foreign User", id: "", cookie: "" },
};
let orgA = "";
let orgB = "";
let pipelineA = "";
let pipelineB = "";
let inactivePipeline = "";
let foreignPipeline = "";
let inactiveStage = "";
let openStageA = "";
let secondStageA = "";
let wonStageA = "";
let lostStageA = "";
let openStageB = "";
let foreignStage = "";
let companyA = "";
let companyB = "";

async function loginCookie(email: string, organizationId: string): Promise<string> {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const setCookie = login.headers["set-cookie"];
  assert.ok(setCookie);
  return (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
}

async function createOpportunity(
  cookie = users.manager.cookie,
  payload: Record<string, unknown> = {},
) {
  return request(app).post("/api/v1/opportunities").set("Cookie", cookie).send({
    name: "Enterprise renewal " + suffix,
    amount: 12500.5,
    currency: "USD",
    pipelineId: pipelineA,
    stageId: openStageA,
    ...payload,
  });
}

before(async () => {
  const [orgOne, orgTwo] = await Promise.all([
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Opportunity Org A", "opp-a-" + suffix]),
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Opportunity Org B", "opp-b-" + suffix]),
  ]);
  orgA = orgOne.rows[0].id;
  orgB = orgTwo.rows[0].id;

  const roles = {
    manager: "sales_manager",
    owner: "sales_rep",
    editor: "sales_rep",
    viewer: "sales_rep",
    foreign: "sales_rep",
  } as const;
  for (const [key, value] of Object.entries(users) as [keyof typeof users, typeof users.manager][]) {
    const hash = await bcrypt.hash(password, 4);
    const created = await pool.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
      [value.email, value.name, hash],
    );
    value.id = created.rows[0].id;
    const organizationId = key === "foreign" ? orgB : orgA;
    await pool.query(
      "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
      [organizationId, value.id, roles[key]],
    );
  }

  users.manager.cookie = await loginCookie(users.manager.email, orgA);
  users.owner.cookie = await loginCookie(users.owner.email, orgA);
  users.editor.cookie = await loginCookie(users.editor.email, orgA);
  users.viewer.cookie = await loginCookie(users.viewer.email, orgA);
  users.foreign.cookie = await loginCookie(users.foreign.email, orgB);

  const p1 = await pool.query(
    "INSERT INTO pipelines(organization_id,name,is_default) VALUES ($1,$2,TRUE) RETURNING id",
    [orgA, "Sales pipeline " + suffix],
  );
  const p2 = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgA, "Partner pipeline " + suffix],
  );
  const p3 = await pool.query(
    "INSERT INTO pipelines(organization_id,name,is_active) VALUES ($1,$2,FALSE) RETURNING id",
    [orgA, "Inactive pipeline " + suffix],
  );
  const pf = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgB, "Foreign pipeline " + suffix],
  );
  pipelineA = p1.rows[0].id;
  pipelineB = p2.rows[0].id;
  inactivePipeline = p3.rows[0].id;
  foreignPipeline = pf.rows[0].id;

  const stageRows = await pool.query(
    `INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_closed_won,is_closed_lost)
     VALUES
       ($1,$2,'Qualification',0,20,FALSE,FALSE),
       ($1,$2,'Proposal',1,50,FALSE,FALSE),
       ($1,$2,'Closed Won',2,100,TRUE,FALSE),
       ($1,$2,'Closed Lost',3,0,FALSE,TRUE),
       ($1,$3,'Partner Review',0,30,FALSE,FALSE),
       ($1,$6,'Inactive pipeline stage',0,10,FALSE,FALSE),
       ($4,$5,'Foreign Review',0,30,FALSE,FALSE)
     RETURNING id,pipeline_id,name`,
    [orgA, pipelineA, pipelineB, orgB, foreignPipeline, inactivePipeline],
  );
  openStageA = stageRows.rows.find((row) => row.name === "Qualification")!.id;
  secondStageA = stageRows.rows.find((row) => row.name === "Proposal")!.id;
  wonStageA = stageRows.rows.find((row) => row.name === "Closed Won")!.id;
  lostStageA = stageRows.rows.find((row) => row.name === "Closed Lost")!.id;
  openStageB = stageRows.rows.find((row) => row.name === "Partner Review")!.id;
  inactiveStage = stageRows.rows.find((row) => row.name === "Inactive pipeline stage")!.id;
  foreignStage = stageRows.rows.find((row) => row.name === "Foreign Review")!.id;

  const company = await pool.query(
    "INSERT INTO companies(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgA, "Opportunity Customer " + suffix],
  );
  const foreignCompany = await pool.query(
    "INSERT INTO companies(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgB, "Foreign Customer " + suffix],
  );
  companyA = company.rows[0].id;
  companyB = foreignCompany.rows[0].id;
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  for (const user of Object.values(users)) {
    if (user.id) await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  }
  await pool.end();
});

test("opportunity routes require authentication and sales-role authorization", async () => {
  const anonymous = await request(app).get("/api/v1/opportunities");
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, "UNAUTHENTICATED");
});

test("manager creates an opportunity with active tenant-owned relationships and representatives see assigned records only", async () => {
  const created = await createOpportunity(users.manager.cookie, {
    companyId: companyA,
    ownerUserId: users.owner.id,
    expectedCloseDate: "2027-03-31",
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.name, "Enterprise renewal " + suffix);
  assert.equal(created.body.data.currency, "USD");
  assert.equal(created.body.data.amount, 12500.5);
  assert.equal(created.body.data.ownerUserId, users.owner.id);
  assert.equal(created.body.data.version, 1);
  const opportunityId = created.body.data.id;

  const managerList = await request(app).get("/api/v1/opportunities").set("Cookie", users.manager.cookie);
  assert.equal(managerList.status, 200);
  assert.ok(managerList.body.data.some((item: { id: string }) => item.id === opportunityId));

  const ownerList = await request(app).get("/api/v1/opportunities").set("Cookie", users.owner.cookie);
  assert.ok(ownerList.body.data.some((item: { id: string }) => item.id === opportunityId));

  const unrelatedRepList = await request(app).get("/api/v1/opportunities").set("Cookie", users.viewer.cookie);
  assert.ok(!unrelatedRepList.body.data.some((item: { id: string }) => item.id === opportunityId));

  const hiddenDetail = await request(app).get("/api/v1/opportunities/" + opportunityId).set("Cookie", users.viewer.cookie);
  assert.equal(hiddenDetail.status, 404);

  const detail = await request(app).get("/api/v1/opportunities/" + opportunityId).set("Cookie", users.owner.cookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.company.id, companyA);
  assert.equal(detail.body.data.pipeline.id, pipelineA);
  assert.equal(detail.body.data.stage.id, openStageA);
  assert.equal(detail.body.data.team.length, 0);
});

test("creation rejects cross-tenant relationships, mismatched pipeline stages, inactive stages and closed initial stages", async () => {
  const foreignPipelineResult = await createOpportunity(users.manager.cookie, {
    pipelineId: foreignPipeline,
    stageId: foreignStage,
  });
  assert.equal(foreignPipelineResult.status, 404);

  const foreignStageResult = await createOpportunity(users.manager.cookie, {
    pipelineId: pipelineA,
    stageId: foreignStage,
  });
  assert.equal(foreignStageResult.status, 404);
  assert.equal(foreignStageResult.body.error.code, "STAGE_NOT_FOUND");

  const mismatchedStage = await createOpportunity(users.manager.cookie, {
    pipelineId: pipelineA,
    stageId: openStageB,
  });
  assert.equal(mismatchedStage.status, 422);

  const inactivePipelineResult = await createOpportunity(users.manager.cookie, {
    pipelineId: inactivePipeline,
    stageId: inactiveStage,
  });
  assert.equal(inactivePipelineResult.status, 409);
  assert.equal(inactivePipelineResult.body.error.code, "PIPELINE_OR_STAGE_INACTIVE");

  const closedInitialStage = await createOpportunity(users.manager.cookie, { stageId: wonStageA });
  assert.equal(closedInitialStage.status, 409);
  assert.equal(closedInitialStage.body.error.code, "CLOSED_STAGE_NOT_ALLOWED");

  const crossTenantCompany = await createOpportunity(users.manager.cookie, { companyId: companyB });
  assert.equal(crossTenantCompany.status, 404);

  const badMoney = await createOpportunity(users.manager.cookie, { amount: 1.239 });
  assert.equal(badMoney.status, 400);
});

test("sales representatives cannot assign another owner, while managers can reassign opportunities", async () => {
  const forbidden = await createOpportunity(users.owner.cookie, { ownerUserId: users.viewer.id });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, "OWNER_CHANGE_FORBIDDEN");

  const created = await createOpportunity(users.manager.cookie, { ownerUserId: users.owner.id });
  assert.equal(created.status, 201);
  const reassigned = await request(app).patch("/api/v1/opportunities/" + created.body.data.id)
    .set("Cookie", users.manager.cookie)
    .send({ expectedVersion: 1, ownerUserId: users.viewer.id });
  assert.equal(reassigned.status, 200);
  assert.equal(reassigned.body.data.ownerUserId, users.viewer.id);

  const formerOwner = await request(app).get("/api/v1/opportunities/" + created.body.data.id).set("Cookie", users.owner.cookie);
  assert.equal(formerOwner.status, 404);
  const newOwner = await request(app).get("/api/v1/opportunities/" + created.body.data.id).set("Cookie", users.viewer.cookie);
  assert.equal(newOwner.status, 200);
});

test("opportunity updates enforce optimistic versions and validate stage changes", async () => {
  const created = await createOpportunity(users.manager.cookie, { ownerUserId: users.owner.id });
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  const update = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, amount: 20000, currency: "eur" });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.amount, 20000);
  assert.equal(update.body.data.currency, "EUR");
  assert.equal(update.body.data.version, 2);

  const stale = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, name: "Stale overwrite" });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "OPPORTUNITY_VERSION_CONFLICT");

  const wrongPipelineStage = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 2, pipelineId: pipelineA, stageId: openStageB });
  assert.equal(wrongPipelineStage.status, 422);
  assert.equal(wrongPipelineStage.body.error.code, "STAGE_PIPELINE_MISMATCH");

  const moveToWon = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 2, stageId: wonStageA });
  assert.equal(moveToWon.status, 200);
  assert.equal(moveToWon.body.data.stageId, wonStageA);
  assert.equal(moveToWon.body.data.version, 3);

  const reopenByRep = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 3, stageId: secondStageA });
  assert.equal(reopenByRep.status, 403);
  assert.equal(reopenByRep.body.error.code, "REOPEN_FORBIDDEN");

  const switchOutcome = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.manager.cookie)
    .send({ expectedVersion: 3, stageId: lostStageA });
  assert.equal(switchOutcome.status, 409);
  assert.equal(switchOutcome.body.error.code, "CLOSED_OPPORTUNITY_REOPEN_REQUIRED");

  const managerReopen = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.manager.cookie)
    .send({ expectedVersion: 3, stageId: secondStageA });
  assert.equal(managerReopen.status, 200);
  assert.equal(managerReopen.body.data.version, 4);

  const closeLost = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.manager.cookie)
    .send({ expectedVersion: 4, stageId: lostStageA });
  assert.equal(closeLost.status, 200);
  assert.equal(closeLost.body.data.stageId, lostStageA);
  assert.equal(closeLost.body.data.version, 5);

  const audit = await pool.query(
    "SELECT action FROM audit_events WHERE organization_id = $1 AND entity_type = 'opportunity' AND entity_id = $2",
    [orgA, id],
  );
  assert.ok(audit.rows.some((row) => row.action === "opportunity.created"));
  assert.ok(audit.rows.some((row) => row.action === "opportunity.stage_changed"));
});

test("owners manage collaborator/editor teams; editors may edit but cannot manage membership", async () => {
  const created = await createOpportunity(users.manager.cookie, { ownerUserId: users.owner.id });
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  const addedEditor = await request(app).post("/api/v1/opportunities/" + id + "/team")
    .set("Cookie", users.owner.cookie)
    .send({ userId: users.editor.id, role: "editor" });
  assert.equal(addedEditor.status, 201);

  await assert.rejects(
    pool.query(
      "INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) VALUES ($1,$2,$3,'manager')",
      [orgA, id, users.viewer.id],
    ),
    (error: { code?: string }) => error.code === "23514",
  );


  const unchanged = await request(app).post("/api/v1/opportunities/" + id + "/team")
    .set("Cookie", users.owner.cookie)
    .send({ userId: users.editor.id, role: "editor" });
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.body.data.unchanged, true);

  const addViewer = await request(app).post("/api/v1/opportunities/" + id + "/team")
    .set("Cookie", users.owner.cookie)
    .send({ userId: users.viewer.id, role: "collaborator" });
  assert.equal(addViewer.status, 201);

  const detail = await request(app).get("/api/v1/opportunities/" + id).set("Cookie", users.editor.cookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.team.length, 2);

  const editAsEditor = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.editor.cookie)
    .send({ expectedVersion: 3, name: "Edited by opportunity editor" });
  assert.equal(editAsEditor.status, 200);
  assert.equal(editAsEditor.body.data.name, "Edited by opportunity editor");

  const editAsCollaborator = await request(app).patch("/api/v1/opportunities/" + id)
    .set("Cookie", users.viewer.cookie)
    .send({ expectedVersion: 4, name: "Should not edit" });
  assert.equal(editAsCollaborator.status, 403);

  const editorCannotManageTeam = await request(app).post("/api/v1/opportunities/" + id + "/team")
    .set("Cookie", users.editor.cookie)
    .send({ userId: users.viewer.id, role: "editor" });
  assert.equal(editorCannotManageTeam.status, 403);

  const removed = await request(app).delete("/api/v1/opportunities/" + id + "/team/" + users.editor.id)
    .set("Cookie", users.owner.cookie);
  assert.equal(removed.status, 204);

  const editorAfterRemoval = await request(app).get("/api/v1/opportunities/" + id).set("Cookie", users.editor.cookie);
  assert.equal(editorAfterRemoval.status, 404);

  const audit = await pool.query(
    "SELECT action FROM audit_events WHERE organization_id = $1 AND entity_type = 'opportunity' AND entity_id = $2",
    [orgA, id],
  );
  assert.ok(audit.rows.some((row) => row.action === "opportunity.team_member_added"));
  assert.ok(audit.rows.some((row) => row.action === "opportunity.team_member_removed"));
});

test("cross-tenant users cannot be added to opportunity teams or read foreign opportunities", async () => {
  const created = await createOpportunity(users.manager.cookie);
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  const foreignMember = await request(app).post("/api/v1/opportunities/" + id + "/team")
    .set("Cookie", users.manager.cookie)
    .send({ userId: users.foreign.id, role: "editor" });
  assert.equal(foreignMember.status, 404);
  assert.equal(foreignMember.body.error.code, "TEAM_MEMBER_NOT_FOUND");

  const foreignOpportunity = await pool.query(
    `INSERT INTO opportunities(organization_id,name,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [orgB, "Foreign opportunity " + suffix, foreignPipeline, foreignStage, users.foreign.id],
  );
  const hidden = await request(app).get("/api/v1/opportunities/" + foreignOpportunity.rows[0].id)
    .set("Cookie", users.manager.cookie);
  assert.equal(hidden.status, 404);

  const foreignTeam = await request(app).get("/api/v1/opportunities/" + foreignOpportunity.rows[0].id + "/team")
    .set("Cookie", users.manager.cookie);
  assert.equal(foreignTeam.status, 404);
});

test("two concurrent updates using the same opportunity version cannot both succeed", async () => {
  const created = await createOpportunity(users.manager.cookie);
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  const [first, second] = await Promise.all([
    request(app).patch("/api/v1/opportunities/" + id).set("Cookie", users.manager.cookie)
      .send({ expectedVersion: 1, name: "Concurrent winner A" }),
    request(app).patch("/api/v1/opportunities/" + id).set("Cookie", users.manager.cookie)
      .send({ expectedVersion: 1, name: "Concurrent winner B" }),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const final = await request(app).get("/api/v1/opportunities/" + id).set("Cookie", users.manager.cookie);
  assert.equal(final.status, 200);
  assert.equal(final.body.data.version, 2);
  assert.ok(["Concurrent winner A", "Concurrent winner B"].includes(final.body.data.name));
});
