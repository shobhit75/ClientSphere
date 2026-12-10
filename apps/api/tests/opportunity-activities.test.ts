import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const password = "Activity-test-" + suffix + "-long";
const users = {
  manager: { email: "activity-manager-" + suffix + "@example.test", name: "Activity Manager", id: "", cookie: "" },
  owner: { email: "activity-owner-" + suffix + "@example.test", name: "Activity Owner", id: "", cookie: "" },
  editor: { email: "activity-editor-" + suffix + "@example.test", name: "Activity Editor", id: "", cookie: "" },
  collaborator: { email: "activity-collaborator-" + suffix + "@example.test", name: "Activity Collaborator", id: "", cookie: "" },
  foreign: { email: "activity-foreign-" + suffix + "@example.test", name: "Foreign Activity User", id: "", cookie: "" },
};
let orgA = "";
let orgB = "";
let opportunityId = "";
let foreignOpportunityId = "";

async function loginCookie(email: string, organizationId: string): Promise<string> {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const setCookie = login.headers["set-cookie"];
  assert.ok(setCookie);
  return (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
}

before(async () => {
  const [orgOne, orgTwo] = await Promise.all([
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Activity Org A", "activity-a-" + suffix]),
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Activity Org B", "activity-b-" + suffix]),
  ]);
  orgA = orgOne.rows[0].id;
  orgB = orgTwo.rows[0].id;

  const roles = {
    manager: "sales_manager",
    owner: "sales_rep",
    editor: "sales_rep",
    collaborator: "sales_rep",
    foreign: "sales_rep",
  } as const;

  for (const [key, user] of Object.entries(users) as [keyof typeof users, typeof users.manager][]) {
    const hash = await bcrypt.hash(password, 4);
    const created = await pool.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,$2,$3) RETURNING id",
      [user.email, user.name, hash],
    );
    user.id = created.rows[0].id;
    const organizationId = key === "foreign" ? orgB : orgA;
    await pool.query(
      "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
      [organizationId, user.id, roles[key]],
    );
  }

  for (const key of ["manager", "owner", "editor", "collaborator"] as const) {
    users[key].cookie = await loginCookie(users[key].email, orgA);
  }
  users.foreign.cookie = await loginCookie(users.foreign.email, orgB);

  const pipelineA = await pool.query(
    "INSERT INTO pipelines(organization_id,name,is_default) VALUES ($1,$2,TRUE) RETURNING id",
    [orgA, "Activity pipeline " + suffix],
  );
  const pipelineB = await pool.query(
    "INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id",
    [orgB, "Foreign activity pipeline " + suffix],
  );
  const stageA = await pool.query(
    "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability) VALUES ($1,$2,$3,0,20) RETURNING id",
    [orgA, pipelineA.rows[0].id, "Qualify"],
  );
  const stageB = await pool.query(
    "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability) VALUES ($1,$2,$3,0,20) RETURNING id",
    [orgB, pipelineB.rows[0].id, "Foreign qualify"],
  );

  const localOpportunity = await pool.query(
    "INSERT INTO opportunities(organization_id,name,pipeline_id,stage_id,owner_user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [orgA, "Activity opportunity " + suffix, pipelineA.rows[0].id, stageA.rows[0].id, users.owner.id],
  );
  opportunityId = localOpportunity.rows[0].id;
  const foreignOpportunity = await pool.query(
    "INSERT INTO opportunities(organization_id,name,pipeline_id,stage_id,owner_user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [orgB, "Foreign opportunity " + suffix, pipelineB.rows[0].id, stageB.rows[0].id, users.foreign.id],
  );
  foreignOpportunityId = foreignOpportunity.rows[0].id;

  await pool.query(
    "INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) VALUES ($1,$2,$3,'editor')",
    [orgA, opportunityId, users.editor.id],
  );
  await pool.query(
    "INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) VALUES ($1,$2,$3,'collaborator')",
    [orgA, opportunityId, users.collaborator.id],
  );
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  for (const user of Object.values(users)) {
    if (user.id) await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  }
  await pool.end();
});

test("opportunity activity timeline requires a session and honors opportunity visibility", async () => {
  const anonymous = await request(app).get("/api/v1/opportunities/" + opportunityId + "/activities");
  assert.equal(anonymous.status, 401);

  const owner = await request(app).get("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie);
  assert.equal(owner.status, 200);
  assert.deepEqual(owner.body.data, []);
  assert.equal(owner.body.meta.total, 0);

  const collaborator = await request(app).get("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.collaborator.cookie);
  assert.equal(collaborator.status, 200);

  const unrelated = await request(app).get("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.foreign.cookie);
  assert.equal(unrelated.status, 404);

  const crossTenant = await request(app).get("/api/v1/opportunities/" + foreignOpportunityId + "/activities")
    .set("Cookie", users.manager.cookie);
  assert.equal(crossTenant.status, 404);
});

test("owners and editors can create activities; collaborators are read-only", async () => {
  const ownerCreated = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({
      kind: "task",
      subject: "Send proposal",
      body: "Include the renewal and implementation options.",
      dueAt: "2027-03-15T10:00:00.000Z",
    });
  assert.equal(ownerCreated.status, 201, JSON.stringify(ownerCreated.body));
  assert.equal(ownerCreated.body.data.kind, "task");
  assert.equal(ownerCreated.body.data.owner.id, users.owner.id);
  assert.equal(ownerCreated.body.data.createdBy.id, users.owner.id);
  assert.equal(ownerCreated.body.data.isCompleted, false);
  assert.equal(ownerCreated.body.data.version, 1);

  const editorCreated = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.editor.cookie)
    .send({ kind: "call", subject: "Discovery call completed" });
  assert.equal(editorCreated.status, 201);
  assert.equal(editorCreated.body.data.createdBy.id, users.editor.id);

  const collaboratorCreate = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.collaborator.cookie)
    .send({ kind: "note", subject: "Should not be allowed" });
  assert.equal(collaboratorCreate.status, 403);

  const repAssignment = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "task", subject: "Assign to editor", ownerUserId: users.editor.id });
  assert.equal(repAssignment.status, 403);
  assert.equal(repAssignment.body.error.code, "ACTIVITY_OWNER_CHANGE_FORBIDDEN");

  const managerAssignment = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.manager.cookie)
    .send({ kind: "task", subject: "Manager-assigned task", ownerUserId: users.editor.id });
  assert.equal(managerAssignment.status, 201);
  assert.equal(managerAssignment.body.data.owner.id, users.editor.id);
  assert.equal(managerAssignment.body.data.createdBy.id, users.manager.id);
});

test("task completion uses optimistic versions and non-task activities cannot be completed", async () => {
  const created = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "task", subject: "Prepare commercial proposal" });
  assert.equal(created.status, 201);
  const activityId = created.body.data.id;

  const completed = await request(app).patch("/api/v1/opportunities/activities/" + activityId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, completed: true });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.data.isCompleted, true);
  assert.equal(completed.body.data.version, 2);

  const stale = await request(app).patch("/api/v1/opportunities/activities/" + activityId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, subject: "Stale subject overwrite" });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "ACTIVITY_VERSION_CONFLICT");

  const detail = await request(app).get("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie);
  const current = detail.body.data.find((item: { id: string }) => item.id === activityId);
  assert.equal(current.subject, "Prepare commercial proposal");
  assert.equal(current.isCompleted, true);
  assert.equal(current.version, 2);

  const call = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "call", subject: "Customer call" });
  assert.equal(call.status, 201);
  const invalidCompletion = await request(app).patch("/api/v1/opportunities/activities/" + call.body.data.id)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, completed: true });
  assert.equal(invalidCompletion.status, 422);
  assert.equal(invalidCompletion.body.error.code, "ACTIVITY_COMPLETION_NOT_SUPPORTED");
});

test("team candidate lookup is scoped to the owner/manager, tenant and current membership", async () => {
  const ownerResults = await request(app).get("/api/v1/opportunities/" + opportunityId + "/team/candidates?search=Activity%20Collaborator")
    .set("Cookie", users.owner.cookie);
  assert.equal(ownerResults.status, 200);
  assert.deepEqual(ownerResults.body.data.map((item: { id: string }) => item.id), [users.collaborator.id]);
  assert.ok(!ownerResults.body.data.some((item: { id: string }) => item.id === users.owner.id));
  assert.ok(!ownerResults.body.data.some((item: { id: string }) => item.id === users.editor.id));

  const managerResults = await request(app).get("/api/v1/opportunities/" + opportunityId + "/team/candidates")
    .set("Cookie", users.manager.cookie);
  assert.equal(managerResults.status, 200);
  assert.ok(managerResults.body.data.some((item: { id: string }) => item.id === users.collaborator.id));

  const collaboratorDenied = await request(app).get("/api/v1/opportunities/" + opportunityId + "/team/candidates")
    .set("Cookie", users.collaborator.cookie);
  assert.equal(collaboratorDenied.status, 403);

  const foreignLookup = await request(app).get("/api/v1/opportunities/" + foreignOpportunityId + "/team/candidates")
    .set("Cookie", users.manager.cookie);
  assert.equal(foreignLookup.status, 404);
});

test("activity updates are restricted to the opportunity team and written to the audit log", async () => {
  const created = await request(app).post("/api/v1/opportunities/" + opportunityId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "note", subject: "Customer prefers phased rollout" });
  assert.equal(created.status, 201);
  const activityId = created.body.data.id;

  const unrelated = await request(app).patch("/api/v1/opportunities/activities/" + activityId)
    .set("Cookie", users.foreign.cookie)
    .send({ expectedVersion: 1, subject: "Foreign edit" });
  assert.equal(unrelated.status, 404);

  const audit = await pool.query(
    "SELECT action FROM audit_events WHERE organization_id = $1 AND entity_type = 'activity' AND entity_id = $2",
    [orgA, activityId],
  );
  assert.ok(audit.rows.some((row) => row.action === "activity.created"));
});
