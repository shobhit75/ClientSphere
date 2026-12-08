import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const email = "crm-test-" + suffix + "@example.test";
const password = "Test-password-" + suffix + "-long";
let organizationId = "";
let userId = "";

before(async () => {
  const organization = await pool.query("INSERT INTO organizations(name, slug) VALUES ($1, $2) RETURNING id", ["Test Organization", "test-" + suffix]);
  organizationId = organization.rows[0].id;
  const hash = await bcrypt.hash(password, 4);
  const user = await pool.query("INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING id", [email, "Test User", hash]);
  userId = user.rows[0].id;
  await pool.query("INSERT INTO organization_memberships(organization_id, user_id, role) VALUES ($1, $2, 'sales_manager')", [organizationId, userId]);
});

after(async () => {
  if (organizationId) await pool.query("DELETE FROM organizations WHERE id = $1", [organizationId]);
  if (userId) await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  await pool.end();
});

test("CRM lead endpoints reject anonymous requests", async () => {
  const response = await request(app).get("/api/v1/leads");
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, "UNAUTHENTICATED");
});

test("authenticated users can create, list, and update organization-scoped leads", async () => {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200);
  const cookieHeader = login.headers["set-cookie"];
  assert.ok(cookieHeader);
  const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];
  const created = await request(app).post("/api/v1/leads").set("Cookie", cookie).send({
    firstName: "Asha", lastName: "Sharma", email: "asha-" + suffix + "@example.test",
    companyName: "Northwind", source: "website"
  });
  assert.equal(created.status, 201);
  const leadId = created.body.data.id;
  assert.equal(created.body.data.status, "new");
  const list = await request(app).get("/api/v1/leads").set("Cookie", cookie);
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((lead: { id: string }) => lead.id === leadId));
  const updated = await request(app).patch("/api/v1/leads/" + leadId).set("Cookie", cookie).send({ status: "qualified" });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.status, "qualified");
});

test("lead creation validates input and rejects duplicate email inside one organization", async () => {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  const cookieHeader = login.headers["set-cookie"];
  const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];
  const invalid = await request(app).post("/api/v1/leads").set("Cookie", cookie).send({ firstName: "", lastName: "Missing" });
  assert.equal(invalid.status, 400);
  const value = { firstName: "Duplicate", lastName: "Lead", email: "duplicate-" + suffix + "@example.test" };
  const first = await request(app).post("/api/v1/leads").set("Cookie", cookie).send(value);
  const second = await request(app).post("/api/v1/leads").set("Cookie", cookie).send(value);
  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
});

test("logout revokes the server-side session", async () => {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200);
  const cookieHeader = login.headers["set-cookie"];
  assert.ok(cookieHeader);
  const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];

  const beforeLogout = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
  assert.equal(beforeLogout.status, 200);

  const logout = await request(app).post("/api/v1/auth/logout").set("Cookie", cookie);
  assert.equal(logout.status, 204);

  const afterLogout = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
  assert.equal(afterLogout.status, 401);
  assert.equal(afterLogout.body.error.code, "SESSION_REVOKED");
});
