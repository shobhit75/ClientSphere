import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const password = "Entity-activity-" + suffix + "-long";
const users = {
  manager: { email: "entity-manager-" + suffix + "@example.test", name: "Entity Manager", id: "", cookie: "" },
  owner: { email: "entity-owner-" + suffix + "@example.test", name: "Entity Owner", id: "", cookie: "" },
  peer: { email: "entity-peer-" + suffix + "@example.test", name: "Entity Peer", id: "", cookie: "" },
  foreign: { email: "entity-foreign-" + suffix + "@example.test", name: "Foreign Entity User", id: "", cookie: "" },
};
let orgA = "";
let orgB = "";
let leadId = "";
let contactId = "";
let foreignLeadId = "";
let foreignContactId = "";
let ownerTaskId = "";
let contactNoteId = "";
let managerAssignedTaskId = "";

async function loginCookie(email: string, organizationId: string): Promise<string> {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const setCookie = login.headers["set-cookie"];
  assert.ok(setCookie);
  return (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
}

before(async () => {
  const [orgOne, orgTwo] = await Promise.all([
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Entity activity A", "entity-activity-a-" + suffix]),
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Entity activity B", "entity-activity-b-" + suffix]),
  ]);
  orgA = orgOne.rows[0].id;
  orgB = orgTwo.rows[0].id;

  const roles = {
    manager: "sales_manager",
    owner: "sales_rep",
    peer: "sales_rep",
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

  for (const key of ["manager", "owner", "peer"] as const) {
    users[key].cookie = await loginCookie(users[key].email, orgA);
  }
  users.foreign.cookie = await loginCookie(users.foreign.email, orgB);

  const localLead = await pool.query(
    "INSERT INTO leads(organization_id,first_name,last_name,email,normalized_email,owner_user_id,created_by_user_id) VALUES ($1,'Lead','Owner',$2,$2,$3,$3) RETURNING id",
    [orgA, "lead-" + suffix + "@example.test", users.owner.id],
  );
  leadId = localLead.rows[0].id;
  const localContact = await pool.query(
    "INSERT INTO contacts(organization_id,first_name,last_name,email,owner_user_id) VALUES ($1,'Contact','Owner',$2,$3) RETURNING id",
    [orgA, "contact-" + suffix + "@example.test", users.owner.id],
  );
  contactId = localContact.rows[0].id;

  const otherLead = await pool.query(
    "INSERT INTO leads(organization_id,first_name,last_name,email,normalized_email,owner_user_id,created_by_user_id) VALUES ($1,'Foreign','Lead',$2,$2,$3,$3) RETURNING id",
    [orgB, "foreign-lead-" + suffix + "@example.test", users.foreign.id],
  );
  foreignLeadId = otherLead.rows[0].id;
  const otherContact = await pool.query(
    "INSERT INTO contacts(organization_id,first_name,last_name,email,owner_user_id) VALUES ($1,'Foreign','Contact',$2,$3) RETURNING id",
    [orgB, "foreign-contact-" + suffix + "@example.test", users.foreign.id],
  );
  foreignContactId = otherContact.rows[0].id;
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  for (const user of Object.values(users)) {
    if (user.id) await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  }
  await pool.end();
});

test("lead and contact activity timelines require authentication and stay within the tenant", async () => {
  const anonymousLead = await request(app).get("/api/v1/leads/" + leadId + "/activities");
  const anonymousContact = await request(app).get("/api/v1/contacts/" + contactId + "/activities");
  assert.equal(anonymousLead.status, 401);
  assert.equal(anonymousContact.status, 401);

  const leadTimeline = await request(app).get("/api/v1/leads/" + leadId + "/activities").set("Cookie", users.peer.cookie);
  const contactTimeline = await request(app).get("/api/v1/contacts/" + contactId + "/activities").set("Cookie", users.manager.cookie);
  assert.equal(leadTimeline.status, 200);
  assert.equal(contactTimeline.status, 200);
  assert.equal(leadTimeline.body.meta.total, 0);
  assert.equal(contactTimeline.body.meta.total, 0);

  const foreignLead = await request(app).get("/api/v1/leads/" + foreignLeadId + "/activities").set("Cookie", users.manager.cookie);
  const foreignContact = await request(app).get("/api/v1/contacts/" + foreignContactId + "/activities").set("Cookie", users.owner.cookie);
  assert.equal(foreignLead.status, 404);
  assert.equal(foreignContact.status, 404);

  const invalidKind = await request(app).get("/api/v1/leads/" + leadId + "/activities?kind=whatsapp").set("Cookie", users.owner.cookie);
  assert.equal(invalidKind.status, 400);
});

test("record owners and managers can create activities while assignment remains manager-only", async () => {
  const createdTask = await request(app).post("/api/v1/leads/" + leadId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "task", subject: "Call the lead", body: "Discuss implementation requirements." });
  assert.equal(createdTask.status, 201, JSON.stringify(createdTask.body));
  assert.equal(createdTask.body.data.owner.id, users.owner.id);
  assert.equal(createdTask.body.data.createdBy.id, users.owner.id);
  assert.equal(createdTask.body.data.version, 1);
  ownerTaskId = createdTask.body.data.id;

  const createdNote = await request(app).post("/api/v1/contacts/" + contactId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "note", subject: "Prefers email follow-up" });
  assert.equal(createdNote.status, 201, JSON.stringify(createdNote.body));
  assert.equal(createdNote.body.data.kind, "note");
  contactNoteId = createdNote.body.data.id;

  const peerDenied = await request(app).post("/api/v1/leads/" + leadId + "/activities")
    .set("Cookie", users.peer.cookie)
    .send({ kind: "call", subject: "Unauthorized call" });
  assert.equal(peerDenied.status, 403);

  const repAssignmentDenied = await request(app).post("/api/v1/leads/" + leadId + "/activities")
    .set("Cookie", users.owner.cookie)
    .send({ kind: "task", subject: "Attempted reassignment", ownerUserId: users.peer.id });
  assert.equal(repAssignmentDenied.status, 403);
  assert.equal(repAssignmentDenied.body.error.code, "ACTIVITY_OWNER_CHANGE_FORBIDDEN");

  const managerAssignment = await request(app).post("/api/v1/leads/" + leadId + "/activities")
    .set("Cookie", users.manager.cookie)
    .send({ kind: "task", subject: "Manager-assigned follow-up", ownerUserId: users.peer.id });
  assert.equal(managerAssignment.status, 201, JSON.stringify(managerAssignment.body));
  assert.equal(managerAssignment.body.data.owner.id, users.peer.id);
  assert.equal(managerAssignment.body.data.createdBy.id, users.manager.id);
  managerAssignedTaskId = managerAssignment.body.data.id;

  const foreignAssignment = await request(app).post("/api/v1/contacts/" + contactId + "/activities")
    .set("Cookie", users.manager.cookie)
    .send({ kind: "task", subject: "Cross-tenant assignee", ownerUserId: users.foreign.id });
  assert.equal(foreignAssignment.status, 404);
  assert.equal(foreignAssignment.body.error.code, "ACTIVITY_OWNER_NOT_FOUND");
});

test("entity activity lists filter and paginate; task updates use optimistic versions", async () => {
  const firstPage = await request(app).get("/api/v1/leads/" + leadId + "/activities?page=1&pageSize=1&kind=task")
    .set("Cookie", users.owner.cookie);
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.data.length, 1);
  assert.equal(firstPage.body.meta.page, 1);
  assert.equal(firstPage.body.meta.pageSize, 1);
  assert.ok(firstPage.body.meta.total >= 2);

  const peerEdit = await request(app).patch("/api/v1/activities/" + ownerTaskId)
    .set("Cookie", users.peer.cookie)
    .send({ expectedVersion: 1, subject: "Peer overwrite" });
  assert.equal(peerEdit.status, 403);

  const completed = await request(app).patch("/api/v1/activities/" + ownerTaskId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, completed: true });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.data.isCompleted, true);
  assert.equal(completed.body.data.version, 2);

  const stale = await request(app).patch("/api/v1/activities/" + ownerTaskId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, subject: "Stale lead task edit" });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "ACTIVITY_VERSION_CONFLICT");

  const nonTaskCompletion = await request(app).patch("/api/v1/activities/" + contactNoteId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 1, completed: true });
  assert.equal(nonTaskCompletion.status, 422);
  assert.equal(nonTaskCompletion.body.error.code, "ACTIVITY_COMPLETION_NOT_SUPPORTED");

  const reopened = await request(app).patch("/api/v1/activities/" + ownerTaskId)
    .set("Cookie", users.owner.cookie)
    .send({ expectedVersion: 2, completed: false });
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.data.isCompleted, false);
  assert.equal(reopened.body.data.version, 3);

  const peerAssignedTask = await request(app).patch("/api/v1/activities/" + managerAssignedTaskId)
    .set("Cookie", users.peer.cookie)
    .send({ expectedVersion: 1, subject: "Assignee can update own task" });
  assert.equal(peerAssignedTask.status, 200);
  assert.equal(peerAssignedTask.body.data.version, 2);
});

test("cross-tenant callers cannot update entity activities and activity changes are audited", async () => {
  const foreignEdit = await request(app).patch("/api/v1/activities/" + ownerTaskId)
    .set("Cookie", users.foreign.cookie)
    .send({ expectedVersion: 3, subject: "Foreign tenant edit" });
  assert.equal(foreignEdit.status, 404);

  const localAudit = await pool.query(
    "SELECT action, metadata FROM audit_events WHERE organization_id = $1 AND entity_type = 'activity' AND entity_id = $2 ORDER BY occurred_at",
    [orgA, ownerTaskId],
  );
  assert.ok(localAudit.rows.some((row) => row.action === "activity.created"));
  assert.ok(localAudit.rows.some((row) => row.action === "activity.updated"));
  const createdMetadata = localAudit.rows.find((row) => row.action === "activity.created")?.metadata;
  assert.equal(createdMetadata.entityType, "lead");
  assert.equal(createdMetadata.leadId, leadId);
});
