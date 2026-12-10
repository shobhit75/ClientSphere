import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

type TestUser = {
  id: string;
  email: string;
  fullName: string;
};

type TestFixture = {
  organizationId: string;
  pipelineId: string;
  qualificationStageId: string;
  proposalStageId: string;
  closedWonStageId: string;
  closedLostStageId: string;
  opportunityId: string;
  lifecycleOpportunityId: string;
  activityOpportunityId: string;
  activityId: string;
  taskSubject: string;
  leadId: string;
  leadName: string;
  leadActivitySubject: string;
  contactId: string;
  contactName: string;
  contactActivitySubject: string;
  owner: TestUser;
  manager: TestUser;
  editor: TestUser;
  candidate: TestUser;
  password: string;
};

let database: Pool;
let fixture: TestFixture;

async function createUser(
  organizationId: string,
  role: "sales_rep" | "sales_manager",
  fullName: string,
  email: string,
  passwordHash: string,
): Promise<TestUser> {
  const user = await database.query(
    "INSERT INTO users(email, full_name, password_hash) VALUES ($1,$2,$3) RETURNING id",
    [email, fullName, passwordHash],
  );
  const id = user.rows[0].id as string;
  await database.query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ($1,$2,$3)",
    [organizationId, id, role],
  );
  return { id, email, fullName };
}

async function createOpportunity(
  organizationId: string,
  pipelineId: string,
  stageId: string,
  ownerUserId: string,
  name: string,
  amount: number,
): Promise<string> {
  const result = await database.query(
    "INSERT INTO opportunities(organization_id,name,amount,currency,pipeline_id,stage_id,owner_user_id) " +
    "VALUES ($1,$2,$3,'INR',$4,$5,$6) RETURNING id",
    [organizationId, name, amount, pipelineId, stageId, ownerUserId],
  );
  return result.rows[0].id as string;
}

test.describe("ClientSphere opportunity browser workflows", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is required for browser E2E tests.");
    database = new Pool({ connectionString });

    const suffix = randomUUID();
    const password = "E2E-" + randomUUID() + "-StrongPassword";
    const passwordHash = await bcrypt.hash(password, 4);

    const organization = await database.query(
      "INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id",
      ["ClientSphere Browser E2E " + suffix, "clientsphere-e2e-" + suffix],
    );
    const organizationId = organization.rows[0].id as string;

    const owner = await createUser(
      organizationId, "sales_rep", "E2E Opportunity Owner",
      "e2e-owner-" + suffix + "@example.test", passwordHash,
    );
    const manager = await createUser(
      organizationId, "sales_manager", "E2E Opportunity Manager",
      "e2e-manager-" + suffix + "@example.test", passwordHash,
    );
    const editor = await createUser(
      organizationId, "sales_rep", "E2E Opportunity Editor",
      "e2e-editor-" + suffix + "@example.test", passwordHash,
    );
    const candidate = await createUser(
      organizationId, "sales_rep", "E2E Team Candidate",
      "e2e-candidate-" + suffix + "@example.test", passwordHash,
    );

    const pipeline = await database.query(
      "INSERT INTO pipelines(organization_id,name,is_default) VALUES ($1,$2,TRUE) RETURNING id",
      [organizationId, "E2E Sales Pipeline " + suffix],
    );
    const pipelineId = pipeline.rows[0].id as string;
    const stages = await database.query(
      "INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_closed_won,is_closed_lost) " +
      "VALUES ($1,$2,'Qualification',0,20,FALSE,FALSE),($1,$2,'Proposal',1,60,FALSE,FALSE), " +
      "($1,$2,'Closed Won',2,100,TRUE,FALSE),($1,$2,'Closed Lost',3,0,FALSE,TRUE) " +
      "RETURNING id,name",
      [organizationId, pipelineId],
    );
    const qualificationStageId = stages.rows.find((row) => row.name === "Qualification")!.id as string;
    const proposalStageId = stages.rows.find((row) => row.name === "Proposal")!.id as string;
    const closedWonStageId = stages.rows.find((row) => row.name === "Closed Won")!.id as string;
    const closedLostStageId = stages.rows.find((row) => row.name === "Closed Lost")!.id as string;

    const opportunityId = await createOpportunity(
      organizationId, pipelineId, qualificationStageId, owner.id,
      "E2E Opportunity Version Race " + suffix, 12500.5,
    );
    const activityOpportunityId = await createOpportunity(
      organizationId, pipelineId, qualificationStageId, owner.id,
      "E2E Activity Version Race " + suffix, 4500,
    );
    const lifecycleOpportunityId = await createOpportunity(
      organizationId, pipelineId, qualificationStageId, owner.id,
      "E2E Opportunity Lifecycle Race " + suffix, 9800,
    );

    for (const id of [opportunityId, activityOpportunityId]) {
      await database.query(
        "INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) " +
        "VALUES ($1,$2,$3,'editor')",
        [organizationId, id, editor.id],
      );
    }

    const taskSubject = "E2E Complete commercial proposal " + suffix;
    const activity = await database.query(
      "INSERT INTO activities(organization_id,kind,subject,body,owner_user_id,created_by_user_id,opportunity_id) " +
      "VALUES ($1,'task',$2,'Complete the proposal and attach pricing.',$3,$3,$4) RETURNING id",
      [organizationId, taskSubject, owner.id, activityOpportunityId],
    );

    const leadName = "E2E Lead Profile";
    const lead = await database.query(
      "INSERT INTO leads(organization_id,first_name,last_name,email,normalized_email,company_name,source,owner_user_id,created_by_user_id) " +
      "VALUES ($1,'E2E Lead','Profile',$2,$2,'Northwind','browser-e2e',$3,$3) RETURNING id",
      [organizationId, "e2e-lead-" + suffix + "@example.test", owner.id],
    );
    const contactName = "E2E Contact Profile";
    const contact = await database.query(
      "INSERT INTO contacts(organization_id,first_name,last_name,email,job_title,owner_user_id) " +
      "VALUES ($1,'E2E Contact','Profile',$2,'Director',$3) RETURNING id",
      [organizationId, "e2e-contact-" + suffix + "@example.test", owner.id],
    );

    fixture = {
      organizationId, pipelineId, qualificationStageId, proposalStageId,
      closedWonStageId, closedLostStageId,
      opportunityId, lifecycleOpportunityId, activityOpportunityId, activityId: activity.rows[0].id as string,
      taskSubject, leadId: lead.rows[0].id as string, leadName,
      leadActivitySubject: "E2E Lead activity " + suffix,
      contactId: contact.rows[0].id as string, contactName,
      contactActivitySubject: "E2E Contact activity " + suffix,
      owner, manager, editor, candidate, password,
    };
  });

  test.afterAll(async () => {
    if (fixture?.organizationId) {
      await database.query("DELETE FROM organizations WHERE id = $1", [fixture.organizationId]);
      await database.query(
        "DELETE FROM users WHERE id = ANY($1::uuid[])",
        [[fixture.owner.id, fixture.manager.id, fixture.editor.id, fixture.candidate.id]],
      );
    }
    await database?.end();
  });

  async function signIn(page: Page, user: TestUser): Promise<void> {
    await page.goto("/");
    await page.getByLabel("Work email").fill(user.email);
    await page.getByLabel("Password").fill(fixture.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Sales workspace" })).toBeVisible();
  }

  async function openOpportunity(page: Page, user: TestUser, opportunityId: string): Promise<void> {
    await signIn(page, user);
    await page.goto("/opportunities/" + opportunityId);
    await expect(page.getByRole("heading", { name: /E2E .* Race/ })).toBeVisible();
    await expect(page.getByLabel("Pipeline stage")).toBeVisible();
  }

  test("board opens a tenant-visible opportunity detail", async ({ page }) => {
    await signIn(page, fixture.owner);
    await page.goto("/opportunities");
    await expect(page.getByRole("heading", { name: "Opportunity board" })).toBeVisible();
    const opportunityLink = page.getByRole("link", { name: /E2E Opportunity Version Race/ });
    await expect(opportunityLink).toBeVisible();
    await opportunityLink.click();
    await expect(page.getByText("Opportunity detail")).toBeVisible();
    await expect(page.getByLabel("Pipeline stage")).toHaveValue(fixture.qualificationStageId);
  });

  test("a stale opportunity form reloads instead of overwriting a teammate's stage change", async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const editorContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const editorPage = await editorContext.newPage();

    try {
      await Promise.all([
        openOpportunity(ownerPage, fixture.owner, fixture.opportunityId),
        openOpportunity(editorPage, fixture.editor, fixture.opportunityId),
      ]);

      await expect(ownerPage.getByLabel("Pipeline stage")).toHaveValue(fixture.qualificationStageId);
      await expect(editorPage.getByLabel("Pipeline stage")).toHaveValue(fixture.qualificationStageId);

      await ownerPage.getByLabel("Pipeline stage").selectOption(fixture.proposalStageId);
      await ownerPage.getByRole("button", { name: "Save changes" }).click();
      await expect(ownerPage.getByRole("status")).toContainText("Opportunity saved");
      await expect(ownerPage.getByLabel("Pipeline stage")).toHaveValue(fixture.proposalStageId);

      await editorPage.getByLabel("Amount").fill("15000");
      await editorPage.getByRole("button", { name: "Save changes" }).click();

      await expect(editorPage.getByRole("status")).toContainText(
        "Another user updated this opportunity first",
      );
      await expect(editorPage.getByLabel("Pipeline stage")).toHaveValue(fixture.proposalStageId);
      await expect(editorPage.getByLabel("Amount")).toHaveValue("12500.5");

      const stored = await database.query(
        "SELECT stage_id, amount, version FROM opportunities WHERE id = $1 AND organization_id = $2",
        [fixture.opportunityId, fixture.organizationId],
      );
      expect(stored.rows[0].stage_id).toBe(fixture.proposalStageId);
      expect(Number(stored.rows[0].amount)).toBe(12500.5);
      expect(stored.rows[0].version).toBe(2);
    } finally {
      await ownerContext.close();
      await editorContext.close();
    }
  });

  test("a stale task completion reloads the completed task instead of overwriting its version", async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const editorContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const editorPage = await editorContext.newPage();

    try {
      await Promise.all([
        openOpportunity(ownerPage, fixture.owner, fixture.activityOpportunityId),
        openOpportunity(editorPage, fixture.editor, fixture.activityOpportunityId),
      ]);

      const ownerTask = ownerPage.locator("article").filter({ hasText: fixture.taskSubject });
      const editorTask = editorPage.locator("article").filter({ hasText: fixture.taskSubject });
      await expect(ownerTask.getByRole("button", { name: "Mark complete" })).toBeVisible();
      await expect(editorTask.getByRole("button", { name: "Mark complete" })).toBeVisible();

      await ownerTask.getByRole("button", { name: "Mark complete" }).click();
      await expect(ownerPage.getByRole("status")).toContainText("Task marked complete");
      await expect(ownerTask.getByText("Completed")).toBeVisible();

      await editorTask.getByRole("button", { name: "Mark complete" }).click();
      await expect(editorPage.getByRole("status")).toContainText(
        "This activity changed in another session",
      );

      const reloadedTask = editorPage.locator("article").filter({ hasText: fixture.taskSubject });
      await expect(reloadedTask.getByText("Completed")).toBeVisible();
      await expect(reloadedTask.getByRole("button", { name: "Reopen task" })).toBeVisible();

      const stored = await database.query(
        "SELECT completed_at, version FROM activities WHERE id = $1 AND organization_id = $2",
        [fixture.activityId, fixture.organizationId],
      );
      expect(stored.rows[0].completed_at).not.toBeNull();
      expect(stored.rows[0].version).toBe(2);
    } finally {
      await ownerContext.close();
      await editorContext.close();
    }
  });

  test("lead and contact profiles expose their own paginated activity timelines", async ({ page }) => {
    await signIn(page, fixture.owner);

    await page.goto("/leads/" + fixture.leadId);
    await expect(page.getByRole("heading", { name: fixture.leadName })).toBeVisible();
    await page.route("**/api/v1/leads/" + fixture.leadId + "/score", async (route) => {
      expect(route.request().postDataJSON()).toEqual({});
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            leadId: fixture.leadId,
            score: 88,
            band: "high",
            actionable: true,
            scoringVersion: "rules-v1",
            method: "deterministic_rules",
            limitations: ["Tested UI response: deterministic heuristic, not a calibrated prediction."],
            factors: [{
              key: "source",
              label: "Acquisition source",
              points: 30,
              maximumPoints: 30,
              reason: "Referral source contributes 30 of 30 points.",
            }],
          },
        }),
      });
    });
    await page.getByRole("button", { name: "Calculate lead score" }).click();
    await expect(page.getByRole("heading", { name: "Lead score: 88/100" })).toBeVisible();
    await expect(page.getByText("high", { exact: true })).toBeVisible();
    await expect(page.getByText("Acquisition source", { exact: true })).toBeVisible();
    await expect(page.getByText("Referral source contributes 30 of 30 points.", { exact: true })).toBeVisible();
    await expect(page.getByText(/deterministic heuristic, not a calibrated prediction/)).toBeVisible();

    await expect(page.getByRole("heading", { name: "Activity timeline" })).toBeVisible();
    await page.getByLabel("Activity type").selectOption("email");
    await page.getByLabel("Subject").first().fill(fixture.leadActivitySubject);
    await page.getByRole("button", { name: "Add activity" }).click();
    await expect(page.getByRole("status")).toContainText("Activity added");
    await expect(page.getByText(fixture.leadActivitySubject, { exact: true })).toBeVisible();

    await page.goto("/contacts/" + fixture.contactId);
    await expect(page.getByRole("heading", { name: fixture.contactName })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Activity timeline" })).toBeVisible();
    await page.getByLabel("Activity type").selectOption("call");
    await page.getByLabel("Subject").first().fill(fixture.contactActivitySubject);
    await page.getByRole("button", { name: "Add activity" }).click();
    await expect(page.getByRole("status")).toContainText("Activity added");
    await expect(page.getByText(fixture.contactActivitySubject, { exact: true })).toBeVisible();

    const saved = await database.query(
      "SELECT lead_id, contact_id, kind FROM activities WHERE organization_id = $1 AND subject = ANY($2::text[]) ORDER BY subject",
      [fixture.organizationId, [fixture.leadActivitySubject, fixture.contactActivitySubject]],
    );
    expect(saved.rows).toHaveLength(2);
    expect(saved.rows.find((row) => row.lead_id)?.kind).toBe("email");
    expect(saved.rows.find((row) => row.contact_id)?.kind).toBe("call");
  });

  test("manager can close won/lost and is the only role that can reopen a closed opportunity", async ({ browser }) => {
    const managerContext = await browser.newContext();
    const ownerContext = await browser.newContext();
    const managerPage = await managerContext.newPage();
    const ownerPage = await ownerContext.newPage();

    try {
      await openOpportunity(managerPage, fixture.manager, fixture.lifecycleOpportunityId);
      await managerPage.getByLabel("Pipeline stage").selectOption(fixture.closedWonStageId);
      await managerPage.getByRole("button", { name: "Save changes" }).click();
      await expect(managerPage.getByRole("status")).toContainText("Opportunity saved");
      await expect(managerPage.getByText("Closed won", { exact: true })).toBeVisible();

      const won = await database.query(
        "SELECT stage_id, version FROM opportunities WHERE id = $1 AND organization_id = $2",
        [fixture.lifecycleOpportunityId, fixture.organizationId],
      );
      expect(won.rows[0].stage_id).toBe(fixture.closedWonStageId);
      expect(won.rows[0].version).toBe(2);

      await signIn(ownerPage, fixture.owner);
      await ownerPage.goto("/opportunities/" + fixture.lifecycleOpportunityId);
      await expect(ownerPage.getByText("Closed won", { exact: true })).toBeVisible();
      await expect(ownerPage.getByRole("option", { name: "Qualification", exact: true })).toBeDisabled();
      await expect(ownerPage.getByRole("option", { name: /Closed Lost/ })).toBeDisabled();

      const deniedWonReopen = await ownerPage.context().request.patch(
        "http://localhost:4000/api/v1/opportunities/" + fixture.lifecycleOpportunityId,
        { data: { expectedVersion: 2, stageId: fixture.qualificationStageId } },
      );
      expect(deniedWonReopen.status()).toBe(403);
      expect((await deniedWonReopen.json()).error.code).toBe("REOPEN_FORBIDDEN");

      await managerPage.getByLabel("Pipeline stage").selectOption(fixture.qualificationStageId);
      await managerPage.getByRole("button", { name: "Save changes" }).click();
      await expect(managerPage.getByRole("status")).toContainText("Opportunity saved");
      await expect(managerPage.getByText("Open", { exact: true })).toBeVisible();

      const reopened = await database.query(
        "SELECT stage_id, version FROM opportunities WHERE id = $1 AND organization_id = $2",
        [fixture.lifecycleOpportunityId, fixture.organizationId],
      );
      expect(reopened.rows[0].stage_id).toBe(fixture.qualificationStageId);
      expect(reopened.rows[0].version).toBe(3);

      await managerPage.getByLabel("Pipeline stage").selectOption(fixture.closedLostStageId);
      await managerPage.getByRole("button", { name: "Save changes" }).click();
      await expect(managerPage.getByRole("status")).toContainText("Opportunity saved");
      await expect(managerPage.getByText("Closed lost", { exact: true })).toBeVisible();

      await ownerPage.reload();
      await expect(ownerPage.getByText("Closed lost", { exact: true })).toBeVisible();
      const deniedLostReopen = await ownerPage.context().request.patch(
        "http://localhost:4000/api/v1/opportunities/" + fixture.lifecycleOpportunityId,
        { data: { expectedVersion: 4, stageId: fixture.qualificationStageId } },
      );
      expect(deniedLostReopen.status()).toBe(403);
      expect((await deniedLostReopen.json()).error.code).toBe("REOPEN_FORBIDDEN");

      const lost = await database.query(
        "SELECT stage_id, version FROM opportunities WHERE id = $1 AND organization_id = $2",
        [fixture.lifecycleOpportunityId, fixture.organizationId],
      );
      expect(lost.rows[0].stage_id).toBe(fixture.closedLostStageId);
      expect(lost.rows[0].version).toBe(4);
    } finally {
      await managerContext.close();
      await ownerContext.close();
    }
  });

  test("sales reports render manager and representative scopes and a selectable date window", async ({ browser }) => {
    const managerContext = await browser.newContext();
    const ownerContext = await browser.newContext();
    const managerPage = await managerContext.newPage();
    const ownerPage = await ownerContext.newPage();

    try {
      await signIn(managerPage, fixture.manager);
      await managerPage.goto("/reports/sales");
      await expect(managerPage.getByRole("heading", { name: "Sales reports" })).toBeVisible();
      await expect(managerPage.getByText("Organization-wide report", { exact: false })).toBeVisible();
      await expect(managerPage.getByText("Open opportunities", { exact: true })).toBeVisible();
      await expect(managerPage.getByText("Closed-deal win rate", { exact: true })).toBeVisible();
      await expect(managerPage.getByRole("heading", { name: "Pipeline stage distribution" })).toBeVisible();
      await expect(managerPage.getByRole("heading", { name: "Task follow-through" })).toBeVisible();
      await managerPage.getByLabel("Reporting window").selectOption("90d");
      await expect(managerPage.getByText(/Last 90 days for lead and task cohorts/)).toBeVisible();

      await signIn(ownerPage, fixture.owner);
      await ownerPage.goto("/reports/sales");
      await expect(ownerPage.getByRole("heading", { name: "Sales reports" })).toBeVisible();
      await expect(ownerPage.getByText("Your owned and shared opportunities; your leads and assigned tasks", { exact: false })).toBeVisible();
    } finally {
      await managerContext.close();
      await ownerContext.close();
    }
  });

  test("opportunity owner can add an active organization member as an editor", async ({ page }) => {
    await openOpportunity(page, fixture.owner, fixture.opportunityId);

    await page.getByPlaceholder("Search name or email").fill(fixture.candidate.email);
    await page.getByRole("button", { name: "Search members" }).click();

    const memberSelect = page.getByLabel("Team member to add");
    await expect(memberSelect).toBeVisible();
    await expect(memberSelect.locator("option")).toHaveCount(1);
    await memberSelect.selectOption(fixture.candidate.id);
    await page.getByLabel("Access").selectOption("editor");
    await page.getByRole("button", { name: "Add to team" }).click();

    await expect(page.getByRole("status")).toContainText("was added to the opportunity");
    const teamPanel = page.locator("aside section").filter({ hasText: "Opportunity team" });
    await expect(teamPanel.getByText(fixture.candidate.fullName, { exact: true })).toBeVisible();
    const candidateCard = teamPanel.locator("div")
      .filter({ hasText: fixture.candidate.fullName })
      .filter({ hasText: fixture.candidate.email })
      .last();
    await expect(candidateCard.getByText("editor", { exact: true })).toBeVisible();

    const stored = await database.query(
      "SELECT team_role FROM opportunity_team_members " +
      "WHERE organization_id = $1 AND opportunity_id = $2 AND user_id = $3",
      [fixture.organizationId, fixture.opportunityId, fixture.candidate.id],
    );
    expect(stored.rows[0]?.team_role).toBe("editor");
  });
});
