import "dotenv/config";
import { test, expect } from "@playwright/test";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

test("manager creates an inbound webhook and queues a sandbox email from integrations UI", async ({ page }) => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for browser E2E tests.");
  const database = new Pool({ connectionString });
  const suffix = randomUUID();
  const email = "integrations-e2e-" + suffix + "@example.test";
  const password = "Integrations-E2E-" + randomUUID() + "-Strong";
  const webhookName = "Website form " + suffix;
  let organizationId = "";
  let userId = "";

  try {
    const organization = await database.query(
      "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
      ["Integrations browser E2E " + suffix, "integrations-e2e-" + suffix],
    );
    organizationId = organization.rows[0].id as string;
    const passwordHash = await bcrypt.hash(password, 4);
    const user = await database.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'Integrations E2E Manager',$2) RETURNING id",
      [email, passwordHash],
    );
    userId = user.rows[0].id as string;
    await database.query(
      "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,'sales_manager')",
      [organizationId, userId],
    );

    await page.goto("/");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Sales workspace" })).toBeVisible();

    await page.getByRole("link", { name: "Integrations" }).click();
    await expect(page.getByRole("heading", { name: "CRM integrations" })).toBeVisible();
    await page.getByLabel("Integration name").fill(webhookName);
    await page.getByLabel("Webhook type").selectOption("lead_capture");
    await page.getByRole("button", { name: "Create webhook" }).click();
    await expect(page.getByRole("heading", { name: "One-time webhook key" })).toBeVisible();
    const secret = await page.getByTestId("integration-secret").textContent();
    expect(secret).toBeTruthy();
    expect(secret!.length).toBeGreaterThan(40);
    await expect(page.getByText(webhookName, { exact: true })).toBeVisible();

    await page.getByLabel("Email recipient").fill("buyer-" + suffix + "@example.test");
    await page.getByLabel("Email subject").fill("Integration browser test");
    await page.getByLabel("Email text").fill("Sandbox only; no message is sent.");
    await page.getByRole("button", { name: "Queue sandbox delivery" }).click();
    await expect(page.getByRole("status")).toContainText("No email was sent.");

    await expect.poll(async () => {
      const result = await database.query(
        "SELECT status FROM crm_integration_deliveries WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 1",
        [organizationId],
      );
      return result.rows[0]?.status;
    }, { timeout: 15000, intervals: [500, 1000, 1500] }).toBe("succeeded");

    await page.reload();
    await expect(page.getByText("succeeded", { exact: true })).toBeVisible();
  } finally {
    if (organizationId) await database.query("DELETE FROM organizations WHERE id=$1", [organizationId]);
    if (userId) await database.query("DELETE FROM users WHERE id=$1", [userId]);
    await database.end();
  }
});
