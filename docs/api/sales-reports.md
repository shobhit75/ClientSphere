# Sales reporting API

All routes are mounted under `/api/v1/reports`. The report endpoint requires an active session and one of the CRM sales roles: `crm_admin`, `sales_manager` or `sales_rep`. The organization is taken from the verified session; a caller cannot supply a tenant ID.

## Route

| Method | Route | Purpose |
|---|---|---|
| GET | `/sales` | Return the caller-visible sales dashboard metrics |

Optional query parameter:

- `range`: `7d`, `30d`, `90d` or `365d`; defaults to `30d`. Invalid values return HTTP 400 with `INVALID_REPORT_RANGE`.

## Visibility

- CRM admins and sales managers receive organization-wide opportunity, lead and task aggregates.
- Sales representatives receive opportunities they own or belong to through `opportunity_team_members`; their lead metrics include leads they own; their task metrics include tasks assigned to them.
- Marketing and support roles are not authorized for this sales report.
- Every underlying query includes the authenticated organization ID. Foreign organizations and their records are never included in the query scope.

## Metric definitions

- **Open pipeline**: current opportunities whose stage is neither closed-won nor closed-lost. Amount and probability-weighted amount are grouped by ISO-style three-letter currency code. Currency amounts are never added across currencies.
- **Stage distribution**: current opportunity count and amount grouped by pipeline, stage and currency. This is a current-state distribution, not a stage-transition conversion funnel.
- **Win rate**: currently closed-won opportunities divided by all currently closed-won plus closed-lost opportunities in the caller-visible scope. This is an all-time snapshot and is not restricted by `range`.
- **Lead status mix**: the current status of leads created inside `range`. It does not claim to reconstruct historical status transitions.
- **Task completion**: current completed/open state among tasks created inside `range`. Tasks created before the selected window are not part of this cohort.

The explicit bases are also returned in the response so downstream reports can preserve these semantics.

## Response shape

The endpoint returns:

```json
{
  "data": {
    "scope": "organization",
    "range": "30d",
    "windowDays": 30,
    "pipeline": {
      "openOpportunityCount": 4,
      "openAmountByCurrency": [
        {
          "currency": "INR",
          "opportunityCount": 4,
          "amount": "250000.00",
          "weightedAmount": "137500.0000000000000000"
        }
      ],
      "stages": [
        {
          "currency": "INR",
          "pipeline": "New Business",
          "stage": "Proposal",
          "outcome": "open",
          "opportunityCount": 2,
          "amount": "150000.00"
        }
      ]
    },
    "outcomes": {
      "wonCount": 3,
      "lostCount": 1,
      "closedCount": 4,
      "winRatePercent": 75
    },
    "leads": {
      "createdInWindow": 12,
      "currentStatusByCreatedCohort": {
        "new": 4,
        "contacted": 3,
        "qualified": 2,
        "unqualified": 1,
        "converted": 2
      }
    },
    "tasks": {
      "createdInWindow": 10,
      "completedAmongCreated": 7,
      "openAmongCreated": 3,
      "completionRatePercent": 70
    }
  }
}
```

The example is illustrative; real values come from the caller's authorized CRM records. The response also includes `outcomes.basis`, `leads.statusBasis` and `tasks.basis`.

## Errors

| Status | Code | Meaning |
|---|---|---|
| 400 | `INVALID_REPORT_RANGE` | Unsupported reporting window |
| 401 | `UNAUTHENTICATED` / session error | No valid active session |
| 403 | `FORBIDDEN` | The caller's role cannot access sales reporting |

## Verification

API integration tests create separate organizations, owner/team-visible opportunities, mixed currencies, won/lost records, leads and tasks. They verify tenant isolation, manager-wide visibility, representative ownership/team visibility, metric calculations and window validation. The same dashboard is covered by a production-browser smoke test for manager and representative sessions. CI verification is pending for this branch until the workflow completes.
