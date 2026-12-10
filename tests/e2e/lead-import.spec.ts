import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

let database: Pool;
let organizationId = "";
let userId = "";
let email = "";
let password = "";
let existingEmail = "";
let importEmail = "";

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Sales workspace" })).toBeVisible();
}

test.describe("ClientSphere lead import browser workflow", () => {
  test("maps a CSV, reviews invalid/duplicate rows, and commits only valid leads", async ({ page }) => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is required for browser E2E tests.");
    database = new Pool({ connectionString });

    const suffix = randomUUID();
    password = "Import-E2E-" + randomUUID() + "-Strong";
    email = "import-e2e-" + suffix + "@example.test";
    existingEmail = "existing-e2e-" + suffix + "@example.test";
    importEmail = "new-import-" + suffix + "@example.test";
    const passwordHash = await bcrypt.hash(password, 4);

    try {
      const organization = await database.query(
        "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
        ["ClientSphere Import E2E " + suffix, "clientsphere-import-e2e-" + suffix],
      );
      organizationId = organization.rows[0].id as string;
      const user = await database.query(
        "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'E2E Import Manager',$2) RETURNING id",
        [email, passwordHash],
      );
      userId = user.rows[0].id as string;
      await database.query(
        "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager')",
        [organizationId, userId],
      );
      await database.query(
        `INSERT INTO leads(
           organization_id,first_name,last_name,email,normalized_email,
           owner_user_id,created_by_user_id
         ) VALUES ($1,'Existing','Contact',$2,$2,$3,$3)`,
        [organizationId, existingEmail, userId],
      );

      await signIn(page);
      await page.goto("/imports/leads");
      await page.getByLabel("CSV file").setInputFiles({
        name: "lead-import-e2e.csv",
        mimeType: "text/csv",
        buffer: Buffer.from([
          "First Name,Last Name,Email,Company Name",
          "Asha,Importer," + importEmail + ",Northwind",
          "Existing,Contact," + existingEmail + ",Already Here",
          "Missing,,invalid-email,No Company",
        ].join("\n")),
      });

      await expect(page.getByLabel("First name column")).toHaveValue("0");
      await expect(page.getByLabel("Last name column")).toHaveValue("1");
      await page.getByRole("button", { name: "Preview import" }).click();

      await expect(page.getByRole("heading", { name: "Preview review" })).toBeVisible();
      await expect(page.getByText("Ready to import")).toBeVisible();
      await expect(page.getByText("Duplicate", { exact: true })).toBeVisible();
      await expect(page.getByRole("cell", { name: "Invalid" }).locator("span")).toBeVisible();
      await expect(page.getByText("Existing lead: Existing Contact (" + existingEmail + ")")).toBeVisible();

      await page.getByRole("button", { name: "Commit valid rows" }).click();
      await expect(page.getByRole("status")).toContainText("1 leads created");
      await expect(page.getByRole("button", { name: "Import committed" })).toBeDisabled();

      const imported = await database.query(
        "SELECT id,source FROM leads WHERE organization_id = $1 AND normalized_email = $2",
        [organizationId, importEmail],
      );
      expect(imported.rowCount).toBe(1);
      expect(imported.rows[0].source).toBe("csv_import");
      const job = await database.query(
        "SELECT status,imported_rows,skipped_rows FROM lead_import_jobs WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1",
        [organizationId],
      );
      expect(job.rows[0]).toMatchObject({ status: "committed", imported_rows: 1, skipped_rows: 2 });
    } finally {
      if (organizationId) await database.query("DELETE FROM organizations WHERE id = $1", [organizationId]);
      if (userId) await database.query("DELETE FROM users WHERE id = $1", [userId]);
      await database.end();
    }
  });
});
