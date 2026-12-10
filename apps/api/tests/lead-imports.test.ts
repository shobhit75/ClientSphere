import "dotenv/config";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../src/app";
import { pool } from "../src/db/pool";
import { CsvParseError, parseCsv } from "../src/services/csv";

const suffix = randomUUID();
const password = "Lead-import-" + suffix + "-long";
let orgA = "";
let orgB = "";
let managerId = "";
let foreignId = "";
let peerId = "";
let managerCookie = "";
let foreignCookie = "";
let peerCookie = "";
let existingLeadId = "";

async function loginCookie(email: string, organizationId: string): Promise<string> {
  const login = await request(app).post("/api/v1/auth/login").send({ email, password, organizationId });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const cookieHeader = login.headers["set-cookie"];
  assert.ok(cookieHeader);
  return (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader).split(";")[0];
}

const mapping = { firstName: 0, lastName: 1, email: 2, companyName: 3 };

before(async () => {
  const [first, second] = await Promise.all([
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Lead import A", "lead-import-a-" + suffix]),
    pool.query("INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id", ["Lead import B", "lead-import-b-" + suffix]),
  ]);
  orgA = first.rows[0].id;
  orgB = second.rows[0].id;

  const hash = await bcrypt.hash(password, 4);
  const manager = await pool.query(
    "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'Import Manager',$2) RETURNING id",
    ["import-manager-" + suffix + "@example.test", hash],
  );
  const peer = await pool.query(
    "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'Import Peer',$2) RETURNING id",
    ["import-peer-" + suffix + "@example.test", hash],
  );
  const foreign = await pool.query(
    "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'Foreign Manager',$2) RETURNING id",
    ["import-foreign-" + suffix + "@example.test", hash],
  );
  managerId = manager.rows[0].id;
  peerId = peer.rows[0].id;
  foreignId = foreign.rows[0].id;

  await pool.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager'),($1,$3,'sales_rep'),($4,$5,'sales_manager')",
    [orgA, managerId, peerId, orgB, foreignId],
  );
  managerCookie = await loginCookie("import-manager-" + suffix + "@example.test", orgA);
  peerCookie = await loginCookie("import-peer-" + suffix + "@example.test", orgA);
  foreignCookie = await loginCookie("import-foreign-" + suffix + "@example.test", orgB);

  const existing = await pool.query(
    `INSERT INTO leads(
       organization_id,first_name,last_name,email,normalized_email,
       owner_user_id,created_by_user_id
     ) VALUES ($1,'Existing','Lead',$2,$2,$3,$3) RETURNING id`,
    [orgA, "existing-" + suffix + "@example.test", managerId],
  );
  existingLeadId = existing.rows[0].id;
});

after(async () => {
  if (orgB) await pool.query("DELETE FROM organizations WHERE id = $1", [orgB]);
  if (orgA) await pool.query("DELETE FROM organizations WHERE id = $1", [orgA]);
  if (foreignId) await pool.query("DELETE FROM users WHERE id = $1", [foreignId]);
  if (peerId) await pool.query("DELETE FROM users WHERE id = $1", [peerId]);
  if (managerId) await pool.query("DELETE FROM users WHERE id = $1", [managerId]);
  await pool.end();
});

test("CSV parser handles quoted commas, escaped quotes and embedded newlines", () => {
  const records = parseCsv('First,Last,Notes\r\nAsha,"Patel, Jr.","said ""hello""\nand left"\r\n');
  assert.deepEqual(records, [
    ["First", "Last", "Notes"],
    ["Asha", "Patel, Jr.", "said \"hello\"\nand left"],
  ]);
  assert.throws(() => parseCsv('First,Last\nAsha,"unterminated'), CsvParseError);
});

test("preview validates rows and surfaces existing and same-file duplicate candidates", async () => {
  const csvText = [
    "First Name,Last Name,Email,Company Name",
    "Asha,Sharma,asha-" + suffix + "@example.test,Northwind",
    "Existing,Lead,existing-" + suffix + "@example.test,Contoso",
    "Asha,Repeated,asha-" + suffix + "@example.test,Northwind",
    "Missing,,not-an-email,No Company",
  ].join("\n");
  const idempotencyKey = randomUUID();
  const preview = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({ fileName: "prospects.csv", csvText, mapping, idempotencyKey });

  assert.equal(preview.status, 201, JSON.stringify(preview.body));
  assert.equal(preview.body.data.totalRows, 4);
  assert.equal(preview.body.data.validRows, 1);
  assert.equal(preview.body.data.invalidRows, 1);
  assert.equal(preview.body.data.duplicateRows, 2);

  const details = await request(app).get("/api/v1/lead-imports/" + preview.body.data.id + "?pageSize=100")
    .set("Cookie", managerCookie);
  assert.equal(details.status, 200);
  const existingDuplicate = details.body.rows.find((row: any) => row.rowNumber === 3);
  const fileDuplicate = details.body.rows.find((row: any) => row.rowNumber === 4);
  const invalid = details.body.rows.find((row: any) => row.rowNumber === 5);
  assert.equal(existingDuplicate.status, "duplicate");
  assert.equal(existingDuplicate.duplicateCandidates[0].leadId, existingLeadId);
  assert.equal(fileDuplicate.status, "duplicate");
  assert.equal(fileDuplicate.duplicateCandidates[0].type, "row");
  assert.equal(fileDuplicate.duplicateCandidates[0].rowNumber, 2);
  assert.equal(invalid.status, "invalid");
  assert.ok(invalid.errors.some((message: string) => message.includes("Last name is required")));
  assert.ok(invalid.errors.some((message: string) => message.includes("Email must be a valid")));

  const retried = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({ fileName: "prospects.csv", csvText, mapping, idempotencyKey });
  assert.equal(retried.status, 200);
  assert.equal(retried.body.reused, true);
  assert.equal(retried.body.data.id, preview.body.data.id);

  const reusedKey = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({ fileName: "different.csv", csvText: csvText + "\nAnother,Person,,", mapping, idempotencyKey });
  assert.equal(reusedKey.status, 409);
  assert.equal(reusedKey.body.error.code, "IMPORT_IDEMPOTENCY_KEY_REUSED");
});

test("commit imports only valid rows and repeated commit is idempotent", async () => {
  const email = "commit-" + suffix + "@example.test";
  const csvText = [
    "First Name,Last Name,Email,Company Name",
    "Grace,Hopper," + email + ",Compilers Inc",
    "Existing,Again,existing-" + suffix + "@example.test,Duplicate Co",
    ",Invalid,invalid-" + suffix + "@example.test,No First Name",
  ].join("\n");
  const preview = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({ fileName: "commit.csv", csvText, mapping, idempotencyKey: randomUUID() });
  assert.equal(preview.status, 201, JSON.stringify(preview.body));
  const importId = preview.body.data.id;

  const committed = await request(app).post("/api/v1/lead-imports/" + importId + "/commit")
    .set("Cookie", managerCookie);
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  assert.equal(committed.body.data.importedRows, 1);
  assert.equal(committed.body.data.invalidRows, 1);
  assert.equal(committed.body.data.duplicateRows, 1);
  assert.equal(committed.body.data.skippedRows, 2);

  const repeated = await request(app).post("/api/v1/lead-imports/" + importId + "/commit")
    .set("Cookie", managerCookie);
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.alreadyCommitted, true);
  assert.equal(repeated.body.data.importedRows, 1);

  const imported = await pool.query(
    "SELECT id,source FROM leads WHERE organization_id = $1 AND normalized_email = $2",
    [orgA, email],
  );
  assert.equal(imported.rowCount, 1);
  assert.equal(imported.rows[0].source, "csv_import");

  const job = await pool.query(
    "SELECT status,imported_rows,skipped_rows FROM lead_import_jobs WHERE id = $1 AND organization_id = $2",
    [importId, orgA],
  );
  assert.equal(job.rows[0].status, "committed");
  assert.equal(job.rows[0].imported_rows, 1);
  assert.equal(job.rows[0].skipped_rows, 2);

  const audit = await pool.query(
    "SELECT action FROM audit_events WHERE organization_id = $1 AND entity_id = $2",
    [orgA, imported.rows[0].id],
  );
  assert.ok(audit.rows.some((row) => row.action === "lead.imported"));
});

test("imports enforce authentication, tenant scope, mapping integrity and upload bounds", async () => {
  const anonymous = await request(app).get("/api/v1/lead-imports");
  assert.equal(anonymous.status, 401);

  const preview = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({
      fileName: "bad.csv",
      csvText: "First Name,Last Name\nA,B",
      mapping: { firstName: 0, lastName: 0 },
      idempotencyKey: randomUUID(),
    });
  assert.equal(preview.status, 400);

  const tooLarge = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({
      fileName: "large.csv",
      csvText: "x".repeat(512 * 1024 + 1),
      mapping,
      idempotencyKey: randomUUID(),
    });
  assert.equal(tooLarge.status, 413);

  const created = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({
      fileName: "tenant.csv",
      csvText: "First,Last,Email\nLocal,Lead,local-" + suffix + "@example.test",
      mapping: { firstName: 0, lastName: 1, email: 2 },
      idempotencyKey: randomUUID(),
    });
  assert.equal(created.status, 201);

  const peerList = await request(app).get("/api/v1/lead-imports").set("Cookie", peerCookie);
  assert.equal(peerList.status, 200);
  assert.equal(peerList.body.data.length, 0);
  const managerList = await request(app).get("/api/v1/lead-imports").set("Cookie", managerCookie);
  assert.ok(managerList.body.data.some((job: { id: string }) => job.id === created.body.data.id));

  const peerRead = await request(app).get("/api/v1/lead-imports/" + created.body.data.id)
    .set("Cookie", peerCookie);
  assert.equal(peerRead.status, 404);
  const peerCommit = await request(app).post("/api/v1/lead-imports/" + created.body.data.id + "/commit")
    .set("Cookie", peerCookie);
  assert.equal(peerCommit.status, 404);

  const foreignRead = await request(app).get("/api/v1/lead-imports/" + created.body.data.id)
    .set("Cookie", foreignCookie);
  assert.equal(foreignRead.status, 404);

  const foreignCommit = await request(app).post("/api/v1/lead-imports/" + created.body.data.id + "/commit")
    .set("Cookie", foreignCookie);
  assert.equal(foreignCommit.status, 404);
});


test("import history retention is tenant-scoped, manager-controlled, and purges row payloads without deleting leads", async () => {
  const defaultPolicy = await request(app).get("/api/v1/lead-imports/retention").set("Cookie", managerCookie);
  assert.equal(defaultPolicy.status, 200);
  assert.equal(defaultPolicy.body.data.retentionDays, 90);

  const peerPolicy = await request(app).get("/api/v1/lead-imports/retention").set("Cookie", peerCookie);
  assert.equal(peerPolicy.status, 403);

  const invalidPolicy = await request(app).put("/api/v1/lead-imports/retention")
    .set("Cookie", managerCookie).send({ retentionDays: 10 });
  assert.equal(invalidPolicy.status, 400);

  const peerUpdate = await request(app).put("/api/v1/lead-imports/retention")
    .set("Cookie", peerCookie).send({ retentionDays: 30 });
  assert.equal(peerUpdate.status, 403);

  const updatedPolicy = await request(app).put("/api/v1/lead-imports/retention")
    .set("Cookie", managerCookie).send({ retentionDays: 30 });
  assert.equal(updatedPolicy.status, 200);
  assert.equal(updatedPolicy.body.data.retentionDays, 30);

  const preview = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({
      fileName: "retention-preview.csv",
      csvText: "First,Last,Email,Company\nPreview,Only,preview-" + suffix + "@example.test,Northwind",
      mapping,
      idempotencyKey: randomUUID(),
    });
  assert.equal(preview.status, 201, JSON.stringify(preview.body));
  const previewId = preview.body.data.id;

  const committedPreview = await request(app).post("/api/v1/lead-imports/preview")
    .set("Cookie", managerCookie)
    .send({
      fileName: "retention-committed.csv",
      csvText: "First,Last,Email,Company\nCommitted,Lead,committed-" + suffix + "@example.test,Northwind",
      mapping,
      idempotencyKey: randomUUID(),
    });
  assert.equal(committedPreview.status, 201, JSON.stringify(committedPreview.body));
  const committedId = committedPreview.body.data.id;
  const committed = await request(app).post("/api/v1/lead-imports/" + committedId + "/commit")
    .set("Cookie", managerCookie);
  assert.equal(committed.status, 200, JSON.stringify(committed.body));
  assert.equal(committed.body.data.importedRows, 1);

  const importIds = [previewId, committedId];
  await pool.query(
    "UPDATE lead_import_jobs SET created_at = now() - interval '31 days' WHERE organization_id = $1 AND id = ANY($2::uuid[])",
    [orgA, importIds],
  );

  const summary = await request(app).get("/api/v1/lead-imports/retention").set("Cookie", managerCookie);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.data.retentionDays, 30);
  assert.equal(summary.body.data.pendingImportCount, 2);
  assert.equal(summary.body.data.pendingRowCount, 2);

  const unconfirmed = await request(app).post("/api/v1/lead-imports/retention/purge")
    .set("Cookie", managerCookie).send({});
  assert.equal(unconfirmed.status, 400);

  const peerPurge = await request(app).post("/api/v1/lead-imports/retention/purge")
    .set("Cookie", peerCookie).send({ confirm: true });
  assert.equal(peerPurge.status, 403);

  const purged = await request(app).post("/api/v1/lead-imports/retention/purge")
    .set("Cookie", managerCookie).send({ confirm: true });
  assert.equal(purged.status, 200, JSON.stringify(purged.body));
  assert.equal(purged.body.data.purgedImportCount, 2);
  assert.equal(purged.body.data.purgedRowCount, 2);
  assert.equal(purged.body.data.historyPreserved, true);
  assert.equal(purged.body.data.importedLeadsPreserved, true);

  const previewDetail = await request(app).get("/api/v1/lead-imports/" + previewId)
    .set("Cookie", managerCookie);
  assert.equal(previewDetail.status, 200);
  assert.equal(previewDetail.body.data.retentionExpired, true);
  assert.ok(previewDetail.body.data.rowsPurgedAt);
  assert.equal(previewDetail.body.rows.length, 0);

  const expiredCommit = await request(app).post("/api/v1/lead-imports/" + previewId + "/commit")
    .set("Cookie", managerCookie);
  assert.equal(expiredCommit.status, 410);
  assert.equal(expiredCommit.body.error.code, "IMPORT_RETENTION_EXPIRED");

  const committedDetail = await request(app).get("/api/v1/lead-imports/" + committedId)
    .set("Cookie", managerCookie);
  assert.equal(committedDetail.status, 200);
  assert.equal(committedDetail.body.rows.length, 0);
  assert.equal(committedDetail.body.data.result.importedRows, 1);

  const savedLead = await pool.query(
    "SELECT id FROM leads WHERE organization_id = $1 AND normalized_email = $2",
    [orgA, ("committed-" + suffix + "@example.test").toLowerCase()],
  );
  assert.equal(savedLead.rowCount, 1);

  const foreignPolicy = await request(app).get("/api/v1/lead-imports/retention")
    .set("Cookie", foreignCookie);
  assert.equal(foreignPolicy.status, 200);
  assert.equal(foreignPolicy.body.data.retentionDays, 90);
  assert.equal(foreignPolicy.body.data.pendingImportCount, 0);
});
