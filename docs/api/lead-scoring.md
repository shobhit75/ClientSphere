# Explainable lead scoring

The CRM scoring flow has two trust boundaries:

1. The authenticated Express API selects the lead from the active session's organization and checks the lead owner/manager permission.
2. The internal FastAPI service calculates a deterministic score from non-identifying features. It does not connect to PostgreSQL and does not accept tenant identifiers, names or email addresses.

## CRM route

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/v1/leads/:leadId/score` | Calculate, explain and save a score for a lead visible to the caller |

The route requires an active session and a CRM admin, sales manager or sales representative role. A representative can score only a lead they own; CRM admins and sales managers can score leads in their organization. A lead from another organization returns `404 LEAD_NOT_FOUND`, even when the same user belongs to both organizations.

The request body must be an empty object. Feature values and organization IDs are rejected because Express derives them from PostgreSQL. The numeric score is saved to `leads.score` and a `lead.scored` audit event stores the score, band, actionable flag and scoring version.

The response includes the score, priority band, actionability, scoring version, seven feature contributions, each factor's reason and the limitations of the method. The full explanation is returned to the authorized caller; the database stores the numeric score and compact audit metadata.

## Internal FastAPI route

`POST /v1/leads/score` requires `X-Internal-Service-Token`. The request accepts between 1 and 100 leads. Duplicate lead IDs in a batch, unknown fields, tenant IDs, names, raw emails, negative counts and out-of-range values are rejected.

A scoring input contains only:
- `lead_id`: the UUID selected by Express.
- `source` and `status`: current CRM values.
- `has_valid_email`, `has_company`, `has_job_title`: boolean completeness/contactability signals.
- `activity_count_30d`: timeline item count from the prior 30 days.
- `age_days`: non-negative age of the lead record in days.

## Versioned rules: `rules-v1`

| Factor | Maximum points | Rule |
|---|---:|---|
| Acquisition source | 30 | Referral 30; partner 28; website/web form/inbound 25; event/trade show 20; outbound 12; cold outreach 8; manual 10; imported 8; unrecognized source 5 |
| Valid email | 10 | 10 when a valid email is present; otherwise 0 |
| Company context | 10 | 10 when a company name is present; otherwise 0 |
| Role context | 5 | 5 when a job title is present; otherwise 0 |
| CRM status | 20 | New 5; contacted 10; qualified 20; unqualified 0; converted 0 |
| Recent activity | 15 | 5 points per activity in the last 30 days, capped at three activities |
| Lead recency | 10 | Age 0–7 days: 10; 8–30: 7; 31–90: 4; older: 1 |
| **Total** | **100** | Sum of the factor contributions |

Priority bands are high (70–100), medium (40–69) and low (0–39). Converted and unqualified leads are marked `not_actionable` regardless of their numerical score so historical profile signals do not promote them for active follow-up.

Every returned factor contains `points`, `maximum_points` and a human-readable `reason`; all factor points sum to the returned score.

## Operational safeguards and limitations

- Express derives all features from the current tenant's database query. The Python service is stateless and cannot independently read or enumerate CRM tenants.
- Raw names and email addresses are not sent to Python. The service receives only a UUID and bounded boolean/count/category features.
- The Express route checks that the lead's `updated_at` value has not changed during the scoring call before saving the returned score.
- Scoring calls use the internal service token and a five-second timeout. Missing configuration, service failure and invalid service responses fail closed; they do not write a score.
- Each saved result emits a tenant-scoped `lead.scored` audit event.
- This is a deterministic prioritization heuristic, not a trained model or statistically calibrated probability. It has not been validated against historical conversion outcomes or fairness criteria. It must support human review and must not be used as an automatic decision about a person.
- Activity count treats all lead timeline activity types equally. Unknown source labels receive the conservative baseline until an explicit mapping is added in a new scoring version.

## Configuration and verification

Set `INTELLIGENCE_SERVICE_URL` (local default `http://localhost:8000`) and `INTELLIGENCE_SERVICE_TOKEN` in the API environment. Docker Compose points the API to `http://intelligence:8000` and waits for the intelligence service health check.

Python tests verify deterministic output, contribution arithmetic, recognized/unknown sources, not-actionable statuses, validation, duplicate IDs and service-token enforcement. API integration tests use a local HTTP stub to verify that Express sends only tenant-scoped non-identifying signals, persists the numeric score, records the audit event, denies unauthorized owners and does not forward cross-tenant leads. A Playwright test verifies the explanation panel on the lead profile.
