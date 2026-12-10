import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool";
import { requireAuth, requireRoles } from "../middleware/auth";

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

const reportRoles = requireRoles("crm_admin", "sales_manager", "sales_rep");
const rangeSchema = z.enum(["7d", "30d", "90d", "365d"]);
const leadStatuses = ["new", "contacted", "qualified", "unqualified", "converted"] as const;

function isManager(role: string): boolean {
  return role === "crm_admin" || role === "sales_manager";
}

reportsRouter.get("/sales", reportRoles, async (request, response, next) => {
  const parsedRange = rangeSchema.safeParse(request.query.range ?? "30d");
  if (!parsedRange.success) {
    response.status(400).json({
      error: { code: "INVALID_REPORT_RANGE", message: "Choose 7d, 30d, 90d or 365d." },
    });
    return;
  }

  const auth = request.auth!;
  const organizationWide = isManager(auth.role);
  const days = Number(parsedRange.data.slice(0, -1));

  try {
    // Representatives see opportunities they own or collaborate on. Managers
    // see all opportunities in the authenticated organization.
    const opportunityScope = `
      WITH scoped_opportunities AS (
        SELECT o.id, o.amount, o.currency, p.name AS pipeline_name,
               s.name AS stage_name, s.probability,
               s.is_closed_won, s.is_closed_lost
        FROM opportunities o
        JOIN pipelines p
          ON p.id = o.pipeline_id AND p.organization_id = o.organization_id
        JOIN pipeline_stages s
          ON s.id = o.stage_id
         AND s.pipeline_id = o.pipeline_id
         AND s.organization_id = o.organization_id
        WHERE o.organization_id = $1
          AND (
            $2::boolean = TRUE
            OR o.owner_user_id = $3
            OR EXISTS (
              SELECT 1
              FROM opportunity_team_members tm
              WHERE tm.organization_id = o.organization_id
                AND tm.opportunity_id = o.id
                AND tm.user_id = $3
            )
          )
      )
    `;

    const [currencyTotals, stageRows, leadRows, taskRows] = await Promise.all([
      pool.query(
        opportunityScope + `
          SELECT currency,
                 COUNT(*) FILTER (WHERE NOT is_closed_won AND NOT is_closed_lost)::int AS open_count,
                 COALESCE(SUM(amount) FILTER (WHERE NOT is_closed_won AND NOT is_closed_lost), 0)::text AS open_amount,
                 ROUND(COALESCE(SUM(amount * probability / 100.0)
                   FILTER (WHERE NOT is_closed_won AND NOT is_closed_lost), 0), 2)::text AS weighted_amount,
                 COUNT(*) FILTER (WHERE is_closed_won)::int AS won_count,
                 COUNT(*) FILTER (WHERE is_closed_lost)::int AS lost_count
          FROM scoped_opportunities
          GROUP BY currency
          ORDER BY currency
        `,
        [auth.organizationId, organizationWide, auth.userId],
      ),
      pool.query(
        opportunityScope + `
          SELECT currency, pipeline_name, stage_name, is_closed_won, is_closed_lost,
                 COUNT(*)::int AS opportunity_count,
                 COALESCE(SUM(amount), 0)::text AS amount
          FROM scoped_opportunities
          GROUP BY currency, pipeline_name, stage_name, is_closed_won, is_closed_lost
          ORDER BY pipeline_name, stage_name, currency
        `,
        [auth.organizationId, organizationWide, auth.userId],
      ),
      pool.query(
        `SELECT status, COUNT(*)::int AS lead_count
         FROM leads
         WHERE organization_id = $1
           AND created_at >= now() - make_interval(days => $2::int)
           AND ($3::boolean = TRUE OR owner_user_id = $4)
         GROUP BY status
         ORDER BY status`,
        [auth.organizationId, days, organizationWide, auth.userId],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS created_count,
                COUNT(*) FILTER (WHERE completed_at IS NOT NULL)::int AS completed_count
         FROM activities
         WHERE organization_id = $1
           AND kind = 'task'
           AND created_at >= now() - make_interval(days => $2::int)
           AND ($3::boolean = TRUE OR owner_user_id = $4)`,
        [auth.organizationId, days, organizationWide, auth.userId],
      ),
    ]);

    const openPipelineByCurrency = currencyTotals.rows
      .filter((row) => Number(row.open_count) > 0)
      .map((row) => ({
        currency: row.currency,
        opportunityCount: Number(row.open_count),
        amount: String(row.open_amount),
        weightedAmount: String(row.weighted_amount),
      }));

    const wonCount = currencyTotals.rows.reduce((total, row) => total + Number(row.won_count), 0);
    const lostCount = currencyTotals.rows.reduce((total, row) => total + Number(row.lost_count), 0);
    const closedCount = wonCount + lostCount;
    const leadCounts = Object.fromEntries(leadStatuses.map((status) => [status, 0])) as Record<
      typeof leadStatuses[number], number
    >;
    for (const row of leadRows.rows) {
      leadCounts[row.status as typeof leadStatuses[number]] = Number(row.lead_count);
    }

    const createdTasks = Number(taskRows.rows[0]?.created_count ?? 0);
    const completedTasks = Number(taskRows.rows[0]?.completed_count ?? 0);

    response.json({
      data: {
        scope: organizationWide ? "organization" : "personal_and_shared",
        range: parsedRange.data,
        windowDays: days,
        pipeline: {
          openOpportunityCount: openPipelineByCurrency.reduce((total, row) => total + row.opportunityCount, 0),
          openAmountByCurrency: openPipelineByCurrency,
          stages: stageRows.rows.map((row) => ({
            currency: row.currency,
            pipeline: row.pipeline_name,
            stage: row.stage_name,
            outcome: row.is_closed_won ? "won" : row.is_closed_lost ? "lost" : "open",
            opportunityCount: Number(row.opportunity_count),
            amount: String(row.amount),
          })),
        },
        outcomes: {
          wonCount,
          lostCount,
          closedCount,
          winRatePercent: closedCount === 0 ? 0 : Math.round((wonCount / closedCount) * 10000) / 100,
          basis: "All currently closed opportunities in the caller's visible scope; not limited by the selected lead/task window.",
        },
        leads: {
          createdInWindow: Object.values(leadCounts).reduce((total, count) => total + count, 0),
          currentStatusByCreatedCohort: leadCounts,
          statusBasis: "Current lead status for leads created within the selected window; status transition history is not inferred.",
        },
        tasks: {
          createdInWindow: createdTasks,
          completedAmongCreated: completedTasks,
          openAmongCreated: createdTasks - completedTasks,
          completionRatePercent: createdTasks === 0 ? 0 : Math.round((completedTasks / createdTasks) * 10000) / 100,
          basis: "Tasks created within the selected window, grouped by their current completion state.",
        },
      },
    });
  } catch (error) {
    next(error);
  }
});
