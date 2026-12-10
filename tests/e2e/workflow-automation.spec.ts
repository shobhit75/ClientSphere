import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

test("a manager creates a workflow rule and the worker creates a task for a new lead", async ({ page }) => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for browser E2E tests.");
  const database = new Pool({ connectionString });
  const suffix = randomUUID();
  const email = "workflow-e2e-" + suffix + "@example.test";
  const password = "Workflow-E2E-" + randomUUID() + "-Strong";
  const taskSubject = "Automation follow-up " + suffix;
  let organizationId = "";
  let userId = "";

  try {
    const organization = await database.query(
      "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
      ["Workflow browser E2E " + suffix, "workflow-e2e-" + suffix],
    );
    organizationId = organization.rows[0].id as string;
    const passwordHash = await bcrypt.hash(password, 4);
    const user = await database.query(
      "INSERT INTO users(email,full_name,password_hash) VALUES ($1,'Workflow E2E Manager',$2) RETURNING id",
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

    await page.goto("/automations");
    await expect(page.getByRole("heading", { name: "Workflow automation" })).toBeVisible();
    await page.getByLabel("Automation name").fill("New lead follow-up " + suffix);
    await page.getByLabel("Trigger event").selectOption("lead.created");
    await page.getByLabel("Condition status").selectOption("new");
    await page.getByLabel("Action type").selectOption("create_task");
    await page.getByLabel("Task subject").fill(taskSubject);
    await page.getByLabel("Task due in hours").fill("24");
    await page.getByLabel("Delay before action (seconds)").fill("0");
    await page.getByRole("button", { name: "Create automation" }).click();
    await expect(page.getByText("New lead follow-up " + suffix, { exact: true })).toBeVisible();

    await page.goto("/");
    await page.getByLabel("First name").fill("Automation");
    await page.getByLabel("Last name").fill("Prospect");
    await page.getByLabel("Email").fill("prospect-" + suffix + "@example.test");
    await page.getByLabel("Company").fill("Automation Test Co");
    await page.getByRole("button", { name: "Create lead" }).click();

    await expect.poll(async () => {
      const result = await database.query(
        "SELECT count(*)::int AS total FROM activities WHERE organization_id=$1 AND kind='task' AND subject=$2",
        [organizationId, taskSubject],
      );
      return result.rows[0].total as number;
    }, { timeout: 15000, intervals: [500, 1000, 1500] }).toBe(1);

    await page.goto("/automations");
    await page.reload();
    await expect(page.getByText("succeeded", { exact: true })).toBeVisible();
  } finally {
    if (organizationId) await database.query("DELETE FROM organizations WHERE id=$1", [organizationId]);
    if (userId) await database.query("DELETE FROM users WHERE id=$1", [userId]);
    await database.end();
  }
});
