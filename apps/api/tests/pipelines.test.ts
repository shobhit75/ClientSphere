import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const managerEmail = "pipeline-manager-" + suffix + "@example.test";
const managerPassword = "Pipeline-manager-" + suffix + "-long";
const repEmail = "pipeline-rep-" + suffix + "@example.test";
const repPassword = "Pipeline-rep-" + suffix + "-long";
let orgA = "";
let orgB = "";
let managerId = "";
let repId = "";
let managerCookie = "";
let repCookie = "";
let primaryPipelineId = "";

async function loginCookie(email: string, password: string, organizationId: string): Promise<string> {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const setCookie = login.headers["set-cookie"];
  assert.ok(setCookie);
  return (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
}

before(async () => {
  const first = await pool.query(
    "INSERT INTO organizations(name, slug) VALUES ($1,$2) RETURNING id",
    ["Pipeline Organization A", "pipeline-a-" + suffix]
  );
  const second = await pool.query(
    "INSERT INTO organizations(name, slug) VALUES ($1,$2) RETURNING id",
    ["Pipeline Organization B", "pipeline-b-" + suffix]
  );
  orgA = first.rows[0].id;
  orgB = second.rows[0].id;

  const [managerHash, repHash] = await Promise.all([
    bcrypt.hash(managerPassword, 4),
    bcrypt.hash(repPassword, 4),
  ]);
  const manager = await pool.query(
    "INSERT INTO users(email, full_name, password_hash) VALUES ($1,$2,$3) RETURNING id",
    [managerEmail, "Pipeline Manager", managerHash]
  );
  const rep = await pool.query(
    "INSERT INTO users(email, full_name, password_hash) VALUES ($1,$2,$3) RETURNING id",
    [repEmail, "Pipeline Representative", repHash]
  );
  managerId = manager.rows[0].id;
  repId = rep.rows[0].id;

  await pool.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager'),($3,$2,'sales_manager'),($1,$4,'sales_rep')",
    [orgA, managerId, orgB, repId]
  );
  managerCookie = await loginCookie(managerEmail, managerPassword, orgA);
  repCookie = await loginCookie(repEmail, repPassword, orgA);
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  if (managerId) await pool.query("DELETE FROM users WHERE id = $1", [managerId]);
  if (repId) await pool.query("DELETE FROM users WHERE id = $1", [repId]);
  await pool.end();
});

test("pipeline endpoints require an authenticated organization session", async () => {
  const response = await request(app).get("/api/v1/pipelines");
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, "UNAUTHENTICATED");
});

test("sales managers can create, read and update tenant-owned pipelines and stages", async () => {
  const created = await request(app).post("/api/v1/pipelines").set("Cookie", managerCookie).send({
    name: "Main Sales " + suffix,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.isDefault, true);
  primaryPipelineId = created.body.data.id;

  const second = await request(app).post("/api/v1/pipelines").set("Cookie", managerCookie).send({
    name: "Expansion " + suffix,
  });
  assert.equal(second.status, 201);
  assert.equal(second.body.data.isDefault, false);

  const promote = await request(app).patch("/api/v1/pipelines/" + second.body.data.id)
    .set("Cookie", managerCookie).send({ isDefault: true });
  assert.equal(promote.status, 200);
  assert.equal(promote.body.data.isDefault, true);

  const list = await request(app).get("/api/v1/pipelines").set("Cookie", managerCookie);
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 2);
  assert.equal(list.body.data.filter((item: { isDefault: boolean }) => item.isDefault).length, 1);
  assert.equal(list.body.data[0].id, second.body.data.id);

  const stage = await request(app).post("/api/v1/pipelines/" + primaryPipelineId + "/stages")
    .set("Cookie", managerCookie).send({
      name: "Qualification", position: 0, probability: 20,
    });
  assert.equal(stage.status, 201, JSON.stringify(stage.body));
  assert.equal(stage.body.data.isActive, true);

  const duplicatePosition = await request(app).post("/api/v1/pipelines/" + primaryPipelineId + "/stages")
    .set("Cookie", managerCookie).send({
      name: "Duplicate Position", position: 0, probability: 30,
    });
  assert.equal(duplicatePosition.status, 409);
  assert.equal(duplicatePosition.body.error.code, "STAGE_POSITION_CONFLICT");

  const updated = await request(app).patch(
    "/api/v1/pipelines/" + primaryPipelineId + "/stages/" + stage.body.data.id
  ).set("Cookie", managerCookie).send({
    name: "Discovery", probability: 40, isClosedWon: true,
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.name, "Discovery");
  assert.equal(updated.body.data.isClosedWon, true);

  const switchClosedState = await request(app).patch(
    "/api/v1/pipelines/" + primaryPipelineId + "/stages/" + stage.body.data.id
  ).set("Cookie", managerCookie).send({ isClosedLost: true });
  assert.equal(switchClosedState.status, 200);
  assert.equal(switchClosedState.body.data.isClosedWon, false);
  assert.equal(switchClosedState.body.data.isClosedLost, true);

  const detail = await request(app).get("/api/v1/pipelines/" + primaryPipelineId).set("Cookie", managerCookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.stages.length, 1);
  assert.equal(detail.body.data.stages[0].id, stage.body.data.id);

  const audit = await pool.query(
    "SELECT action FROM audit_events WHERE organization_id = $1 AND entity_type IN ('pipeline','pipeline_stage')",
    [orgA]
  );
  assert.ok(audit.rows.some((row) => row.action === "pipeline.created"));
  assert.ok(audit.rows.some((row) => row.action === "pipeline_stage.created"));
  assert.ok(audit.rows.some((row) => row.action === "pipeline_stage.updated"));
});

test("pipeline and stage APIs never read or mutate another organization's records", async () => {
  const foreignPipeline = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgB, "Foreign pipeline " + suffix]
  );
  const foreignStage = await pool.query(
    "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position) VALUES ($1,$2,$3,0) RETURNING id",
    [orgB, foreignPipeline.rows[0].id, "Foreign stage"]
  );

  const list = await request(app).get("/api/v1/pipelines").set("Cookie", managerCookie);
  assert.equal(list.status, 200);
  assert.ok(!list.body.data.some((item: { id: string }) => item.id === foreignPipeline.rows[0].id));

  const foreignRead = await request(app).get("/api/v1/pipelines/" + foreignPipeline.rows[0].id)
    .set("Cookie", managerCookie);
  assert.equal(foreignRead.status, 404);

  const foreignStages = await request(app).get("/api/v1/pipelines/" + foreignPipeline.rows[0].id + "/stages")
    .set("Cookie", managerCookie);
  assert.equal(foreignStages.status, 404);

  const foreignStageUpdate = await request(app).patch(
    "/api/v1/pipelines/" + primaryPipelineId + "/stages/" + foreignStage.rows[0].id
  ).set("Cookie", managerCookie).send({ name: "Attempted cross-tenant write" });
  assert.equal(foreignStageUpdate.status, 404);

  const foreignStageCreate = await request(app).post("/api/v1/pipelines/" + foreignPipeline.rows[0].id + "/stages")
    .set("Cookie", managerCookie).send({ name: "Attempted stage", position: 1 });
  assert.equal(foreignStageCreate.status, 404);
});

test("sales representatives can read pipelines but cannot manage pipeline definitions", async () => {
  const read = await request(app).get("/api/v1/pipelines").set("Cookie", repCookie);
  assert.equal(read.status, 200);

  const create = await request(app).post("/api/v1/pipelines").set("Cookie", repCookie).send({
    name: "Unauthorized pipeline",
  });
  assert.equal(create.status, 403);
  assert.equal(create.body.error.code, "FORBIDDEN");

  const update = await request(app).patch("/api/v1/pipelines/" + primaryPipelineId)
    .set("Cookie", repCookie).send({ name: "Unauthorized update" });
  assert.equal(update.status, 403);
});

test("database rejects an opportunity stage from a different pipeline in the same organization", async () => {
  const pipelineOne = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgA, "Constraint pipeline one " + suffix]
  );
  const pipelineTwo = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgA, "Constraint pipeline two " + suffix]
  );
  const stageOne = await pool.query(
    "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position) VALUES ($1,$2,'Stage one',0) RETURNING id",
    [orgA, pipelineOne.rows[0].id]
  );
  const stageTwo = await pool.query(
    "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position) VALUES ($1,$2,'Stage two',0) RETURNING id",
    [orgA, pipelineTwo.rows[0].id]
  );

  await assert.rejects(
    pool.query(
      `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
       VALUES ($1,'Mismatched opportunity',100,'USD',$2,$3,$4)`,
      [orgA, pipelineOne.rows[0].id, stageTwo.rows[0].id, managerId]
    ),
    (error: { code?: string }) => error.code === "23503"
  );

  await pool.query(
    `INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id)
     VALUES ($1,'Valid opportunity',100,'USD',$2,$3,$4)`,
    [orgA, pipelineOne.rows[0].id, stageOne.rows[0].id, managerId]
  );

  const stageDeactivate = await request(app).patch(
    "/api/v1/pipelines/" + pipelineOne.rows[0].id + "/stages/" + stageOne.rows[0].id
  ).set("Cookie", managerCookie).send({ isActive: false });
  assert.equal(stageDeactivate.status, 409);
  assert.equal(stageDeactivate.body.error.code, "STAGE_IN_USE");

  const pipelineDeactivate = await request(app).patch("/api/v1/pipelines/" + pipelineOne.rows[0].id)
    .set("Cookie", managerCookie).send({ isActive: false });
  assert.equal(pipelineDeactivate.status, 409);
  assert.equal(pipelineDeactivate.body.error.code, "PIPELINE_IN_USE");
});

test("inactive pipelines reject new stages and invalid stage states are rejected", async () => {
  const created = await request(app).post("/api/v1/pipelines").set("Cookie", managerCookie).send({
    name: "Temporary pipeline " + suffix,
  });
  assert.equal(created.status, 201);
  const pipelineId = created.body.data.id;

  const deactivate = await request(app).patch("/api/v1/pipelines/" + pipelineId)
    .set("Cookie", managerCookie).send({ isActive: false });
  assert.equal(deactivate.status, 200);
  assert.equal(deactivate.body.data.isActive, false);
  assert.equal(deactivate.body.data.isDefault, false);

  const stageCreate = await request(app).post("/api/v1/pipelines/" + pipelineId + "/stages")
    .set("Cookie", managerCookie).send({ name: "Blocked stage", position: 0 });
  assert.equal(stageCreate.status, 409);
  assert.equal(stageCreate.body.error.code, "PIPELINE_INACTIVE");

  const invalidState = await request(app).post("/api/v1/pipelines/" + primaryPipelineId + "/stages")
    .set("Cookie", managerCookie).send({
      name: "Invalid closed stage", position: 77, isClosedWon: true, isClosedLost: true,
    });
  assert.equal(invalidState.status, 400);

  const invalidId = await request(app).get("/api/v1/pipelines/not-a-uuid").set("Cookie", managerCookie);
  assert.equal(invalidId.status, 400);
});
