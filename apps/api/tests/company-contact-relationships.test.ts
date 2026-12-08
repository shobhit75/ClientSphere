import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";

const suffix = randomUUID();
const email = "relationship-test-" + suffix + "@example.test";
const password = "Relationship-test-" + suffix + "-long";
let orgA = "";
let orgB = "";
let userId = "";
let cookie = "";

before(async () => {
  const first = await pool.query("INSERT INTO organizations(name, slug) VALUES ($1, $2) RETURNING id", ["ClientSphere A", "rel-a-" + suffix]);
  const second = await pool.query("INSERT INTO organizations(name, slug) VALUES ($1, $2) RETURNING id", ["ClientSphere B", "rel-b-" + suffix]);
  orgA = first.rows[0].id;
  orgB = second.rows[0].id;

  const hash = await bcrypt.hash(password, 4);
  const user = await pool.query("INSERT INTO users(email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING id", [email, "Relationship Tester", hash]);
  userId = user.rows[0].id;
  await pool.query("INSERT INTO organization_memberships(organization_id, user_id, role) VALUES ($1, $2, 'sales_manager'), ($3, $2, 'sales_manager')", [orgA, userId, orgB]);

  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId: orgA });
  assert.equal(login.status, 200);
  const setCookie = login.headers["set-cookie"];
  cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  if (userId) await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  await pool.end();
});

test("a contact can be associated with two companies and both profile views expose the relationship", async () => {
  const northwind = await request(app).post("/api/v1/companies").set("Cookie", cookie).send({
    name: "Northwind " + suffix, industry: "Technology"
  });
  const contoso = await request(app).post("/api/v1/companies").set("Cookie", cookie).send({
    name: "Contoso " + suffix
  });
  assert.equal(northwind.status, 201);
  assert.equal(contoso.status, 201);

  const contact = await request(app).post("/api/v1/contacts").set("Cookie", cookie).send({
    firstName: "Mira", lastName: "Patel", email: "mira-" + suffix + "@example.test"
  });
  assert.equal(contact.status, 201);

  const firstLink = await request(app).post("/api/v1/contacts/" + contact.body.data.id + "/companies").set("Cookie", cookie).send({
    companyId: northwind.body.data.id, relationshipTitle: "Director", isPrimary: true
  });
  const secondLink = await request(app).post("/api/v1/contacts/" + contact.body.data.id + "/companies").set("Cookie", cookie).send({
    companyId: contoso.body.data.id, relationshipTitle: "Advisor"
  });
  assert.equal(firstLink.status, 200);
  assert.equal(secondLink.status, 200);

  const contactProfile = await request(app).get("/api/v1/contacts/" + contact.body.data.id).set("Cookie", cookie);
  assert.equal(contactProfile.status, 200);
  assert.equal(contactProfile.body.data.companies.length, 2);
  assert.equal(contactProfile.body.data.companies.filter((item: { isPrimary: boolean }) => item.isPrimary).length, 1);

  const companyProfile = await request(app).get("/api/v1/companies/" + northwind.body.data.id).set("Cookie", cookie);
  assert.equal(companyProfile.status, 200);
  assert.equal(companyProfile.body.data.contacts.length, 1);
  assert.equal(companyProfile.body.data.contacts[0].id, contact.body.data.id);
});

test("company and contact profile APIs do not disclose another organization's records", async () => {
  const otherCompany = await pool.query(
    "INSERT INTO companies(organization_id, name) VALUES ($1, $2) RETURNING id",
    [orgB, "Private company " + suffix]
  );
  const otherContact = await pool.query(
    "INSERT INTO contacts(organization_id, first_name, last_name, owner_user_id) VALUES ($1, 'Private', 'Person', $2) RETURNING id",
    [orgB, userId]
  );

  const companyRead = await request(app).get("/api/v1/companies/" + otherCompany.rows[0].id).set("Cookie", cookie);
  const contactRead = await request(app).get("/api/v1/contacts/" + otherContact.rows[0].id).set("Cookie", cookie);
  assert.equal(companyRead.status, 404);
  assert.equal(contactRead.status, 404);
});

test("contact creation links several companies atomically and rejects cross-tenant company IDs", async () => {
  const validCompanyOne = await pool.query(
    "INSERT INTO companies(organization_id, name) VALUES ($1, $2) RETURNING id",
    [orgA, "Atomic Co One " + suffix]
  );
  const validCompanyTwo = await pool.query(
    "INSERT INTO companies(organization_id, name) VALUES ($1, $2) RETURNING id",
    [orgA, "Atomic Co Two " + suffix]
  );
  const foreignCompany = await pool.query(
    "INSERT INTO companies(organization_id, name) VALUES ($1, $2) RETURNING id",
    [orgB, "Foreign Co " + suffix]
  );

  const successEmail = "atomic-" + suffix + "@example.test";
  const created = await request(app).post("/api/v1/contacts").set("Cookie", cookie).send({
    firstName: "Atomic", lastName: "Contact", email: successEmail,
    companyIds: [validCompanyOne.rows[0].id, validCompanyTwo.rows[0].id]
  });
  assert.equal(created.status, 201);
  const detail = await request(app).get("/api/v1/contacts/" + created.body.data.id).set("Cookie", cookie);
  assert.equal(detail.body.data.companies.length, 2);
  assert.equal(detail.body.data.companies.filter((item: { isPrimary: boolean }) => item.isPrimary).length, 1);

  const rejectedEmail = "rejected-" + suffix + "@example.test";
  const rejected = await request(app).post("/api/v1/contacts").set("Cookie", cookie).send({
    firstName: "Should", lastName: "Rollback", email: rejectedEmail,
    companyIds: [validCompanyOne.rows[0].id, foreignCompany.rows[0].id]
  });
  assert.equal(rejected.status, 404);
  const persisted = await pool.query("SELECT id FROM contacts WHERE organization_id = $1 AND email = $2", [orgA, rejectedEmail]);
  assert.equal(persisted.rowCount, 0);
});
