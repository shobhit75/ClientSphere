# Delivery roadmap

## Current milestone: CRM foundation, pipeline/stage APIs and opportunity management

Implemented in the baseline and this delivery branch:
- Next.js App Router / TypeScript / Tailwind web workspace and Express REST API.
- PostgreSQL migrations for organizations, memberships, leads, contacts, companies, contact-company relationships, pipelines, pipeline stages, opportunities, opportunity team members, activities, revocable sessions and audit events.
- Administrator-provisioned login; no public self-registration or shared demo credentials.
- Signed HttpOnly session cookie, persisted session IDs, database revocation on logout, expiry checks, and active user/membership revalidation on every protected request.
- Lead list/detail/create/update/delete endpoints with organization scope, status filtering, pagination, duplicate-email handling, owner-aware edit checks and transactional audit events.
- Company list/detail/create/update/delete endpoints.
- Contact list/detail/create/update/delete endpoints and company relationship create/remove endpoints.
- Atomic contact creation with up to 50 company IDs; verifies every company belongs to the active organization, creates links in the same transaction, and sets the first selected company as primary.
- Web lead, contact and company directories. Contact form supports selecting multiple companies; contact list displays linked company chips and primary status; company list shows linked contact counts.
- Separate FastAPI sales summary service with Pydantic validation, internal service token and deterministic calculations.
- Organization-scoped pipeline and stage APIs: list/detail/create/update routes, with CRM-admin/sales-manager write permissions and tenant filters on every query.
- Pipeline defaults are unique per organization; pipeline and stage active states, stage positions/probabilities and mutually exclusive closed-won/closed-lost states are validated.
- Pipeline or stage deactivation is blocked while opportunities reference the record.
- Migration 0003 adds pipeline lifecycle fields and a composite opportunity foreign key over organization, pipeline and stage; migration 0004 adds pipeline-stage creation timestamps.
- Pipeline integration tests cover authentication, role restrictions, tenant isolation, audit events, duplicate positions, inactive records and database rejection of a stage from another pipeline in the same organization.
- Opportunity list/create/detail/update APIs with organization-scoped visibility, active company/owner/pipeline/stage validation and transactional audit events.
- Opportunity assignment rules: admins/managers can read across the organization; sales representatives see owned or team-assigned records; owners and team editors can edit; collaborators are read-only.
- Opportunity team endpoints add/change/remove collaborator or editor memberships; only managers/admins or the opportunity owner may manage membership.
- Stage transitions are validated server-side; only managers/admins can reopen closed opportunities or move records between pipelines.
- Migration 0005 introduces an optimistic concurrency version; migration 0006 adds owner/team access indexes and a database constraint for the supported team roles. Opportunity edits and team mutations increment it; stale PATCH requests return 409 rather than overwriting newer data.
- Opportunity API contract and permission matrix: [docs/api/opportunities.md](api/opportunities.md).
- Opportunity Kanban and detail UI have been added on the stacked frontend branch: active pipeline selector, stage columns, drag/drop plus an accessible stage selector, paginated opportunity cards, opportunity detail editing, owner/editor-aware read/write controls, and the opportunity team roster/removal controls. The UI uses optimistic versions and reloads the latest server state after a 409 instead of retrying a stale mutation. Frontend CI verification passed: [run 48568611276](https://github.com/shobhit75/ClientSphere/actions/runs/48568611276) completed successfully after the web type fix and dependency patch.
- Docker Compose for PostgreSQL, Redis, API, web and intelligence; .dockerignore, local-only port binding and environment-based secrets.
- CI for Compose config, Postgres migration, API integration tests, API TypeScript build, web typecheck/build and Python tests.

Verification evidence:
- GitHub Actions run [48552177995](https://github.com/shobhit75/ClientSphere/actions/runs/48552177995) completed successfully for the pipeline/stage API branch.
- It passed Compose config validation, all four PostgreSQL migrations, API integration tests (including revocable sessions, contact-company M:N, cross-tenant pipeline reads/writes, role restrictions, stage lifecycle checks and the composite pipeline/stage foreign key), API TypeScript build, web typecheck/build and FastAPI tests.
- This verifies the CI checks listed above. It does not prove a production deployment, live external integrations, load/security certification or a full runtime/worker drill.
- Opportunity delivery CI: [run 48564132236](https://github.com/shobhit75/ClientSphere/actions/runs/48564132236) completed successfully at the documented API branch head.
- That run passed Compose validation, migrations 0001–0006, the API integration suite (including opportunity tenant visibility, owner assignment, editor/collaborator permissions, close/reopen rules, stale-version rejection, concurrent updates and direct-SQL team-role rejection), API build, web typecheck/build and FastAPI tests.

## Next concrete milestone: lead normalization and duplicate candidates

1. Add deterministic normalization for email, company and source values, and duplicate-candidate explanations without silently merging records.
2. Add import-history and retention controls after operational usage requirements are defined.
3. Add accessibility coverage and deeper workflow security scenarios for the CRM browser suite.
4. Continue security/dependency scans and publish retained Playwright traces/screenshots for failed CI runs.

## Remaining assessment milestones

- Complete Assessment 01 with sales dashboards and broader browser/accessibility coverage; CSV import preview, validation, duplicate review and commit are implemented on PR #8.
- Complete Assessment 02 with automation APIs; CRM entity CRUD, pipeline/opportunity workflows, activities and lead-import APIs are implemented on PR #8.
- Complete Assessment 03 with custom fields, stronger deduplication, concurrent edits and full audit coverage.
- Complete Assessment 04 with team sharing, field restrictions and audit access controls.
- Build Python CSV lead processing, normalization, candidate detection and explainable scoring.
- Expand FastAPI conversion, velocity, forecast and lead-priority analytics from authorized CRM data.
- Add workflow automation with delayed jobs, idempotency, bounded retries, execution history and loop detection.
- Add sandbox email/calendar, telephony webhook and external lead capture.
- Complete Docker runtime validation, non-root configuration, worker lifecycle and resource/network controls.
- Add branch protection, CODEOWNERS and reviewed migration workflow.
- Add security scanning, deployment pipeline, staging, image publishing and rollback.
- Expand unit/API/E2E/security/concurrency/failure tests and coverage report.
- Publish versioned OpenAPI and Postman collection.
- Deploy with TLS, private database, backups, monitoring and restore verification.
- Run incident drills and publish RCAs plus regression tests.

AI/agentic extensions remain required across relevant assessments: provider abstraction, grounded retrieval, tenant-aware ingestion, evaluation datasets, authorized tool calling, human approvals, prompt versioning and AI incident response. They must remain optional so CRM workflows continue when model services are unavailable.


Frontend branch verification:
- PR #4 adds the opportunity Kanban and detail workflow on top of PR #3. The branch uses the existing authenticated API client and cookie session; it does not create a second login/session flow.
- The UI currently supports removing team members for owners/managers, but adding members from a searchable picker awaits a tenant-scoped member-directory endpoint.
- The detail page includes the real opportunity activity timeline for tasks, calls, emails, meetings and notes, including task completion/reopening and optimistic activity-version conflict recovery. The audit log remains separate from user-facing CRM activity.
- GitHub Actions run [48576494844](https://github.com/shobhit75/ClientSphere/actions/runs/48576494844) passed on the Playwright E2E branch. It passed Compose validation, migrations, 26/26 API tests, API build, web typecheck/production build, Chromium browser tests (4/4), Python tests, clean `npm ci` and the npm audit gate (0 vulnerabilities).


## Frontend dependency security baseline
- CI initially reported the web app on Next.js 15.3.3 and React 19.0.0. The web app is on the App Router, so the React Server Components advisories are relevant to its framework dependency chain.
- Updated the declared web dependencies to Next.js 15.5.29 and React/React DOM 19.0.7. Next.js documents 15.5.29 as its patched 15.x release for the November 3, 2026 security release; React's January 26, 2026 update lists patched React Server Component packages beginning at 19.0.4 for the 19.0 line.
- References: [Next.js November 2026 Security Release](https://nextjs.org/blog/november-2026-security-release), [React Server Components security update](https://react.dev/blog/2025/12/11/denial-of-service-and-source-code-exposure-in-react-server-components), [Next.js support policy](https://nextjs.org/support-policy).
- Added a committed npm v3 lockfile and moved CI to `npm ci` plus an enforced `npm audit --audit-level=moderate` gate. The lock resolves Next.js 15.5.29, React/React DOM 19.0.7, PostCSS 8.5.23 and Zod 4.6.7. A root npm override ensures Next.js does not install its earlier nested PostCSS 8.4.31 copy.
- Audit findings were traced to PostCSS source-map/XSS advisories and the October 2026 Zod 3.x memory-exhaustion advisory. Zod 3 has no patched release for the latter; the API was moved to Zod 4.6.7 and passed all API tests/build.
- Verification: [GitHub Actions run 48572371636](https://github.com/shobhit75/ClientSphere/actions/runs/48572371636) completed successfully: clean install, 0 npm audit vulnerabilities, migrations, 26/26 API tests, API build, web typecheck/production build, and Python tests.
- This records the current lockfile graph and npm audit database result; it is not a guarantee that future vulnerabilities cannot emerge. Keep the audit gate active and refresh dependencies regularly.


## Opportunity activities and team-directory API delivery
- Migration 0007 adds creator attribution, optimistic activity versions, updated timestamps and indexes for opportunity history/open tasks.
- The opportunity activity API supports tenant-scoped read/create/update for tasks, calls, emails, meetings and notes. Task completion/reopening is versioned; activity changes emit audit events.
- Opportunity team candidate search is scoped to active members of the current organization and only available to the opportunity owner or CRM managers/admins. Current owner/team members are excluded.
- The opportunity detail page now displays the user-facing timeline, lets owners/editors/managers log activities, supports task completion, and includes team candidate search plus collaborator/editor assignment.
- Verification passed: [GitHub Actions run 48572371636](https://github.com/shobhit75/ClientSphere/actions/runs/48572371636) completed successfully with Compose validation, migrations 0001–0007, 26/26 API tests, API build, web typecheck/production build, Python tests, clean `npm ci` and 0 moderate-or-higher npm advisories.


## Browser workflow assurance delivery
- Added Playwright 1.65.2 and a production-server test configuration. CI starts the compiled Express API and Next.js application, waits for readiness and executes Chromium browser tests against the real PostgreSQL-backed API.
- Four browser tests passed in [run 48576494844](https://github.com/shobhit75/ClientSphere/actions/runs/48576494844): board-to-detail navigation; stale opportunity edit after a teammate's stage move; stale task completion after another user completes the same task; and owner-led addition of an active organization member as an editor.
- The opportunity and activity concurrency scenarios are intentionally tested separately because opportunity `version` and activity `version` are independent concurrency domains.
- CI evidence on the same commit includes 26/26 API tests, successful API/web production builds, Python tests, `npm ci` and 0 moderate-or-higher npm audit findings.
- PR #6 adds this browser-assurance milestone on top of PR #5. No pull request in the stacked sequence has been merged or deployed by this work.


## Lead and contact activity delivery (PR #7)
- The initial relational model already included nullable `lead_id`, `contact_id` and `opportunity_id` references with a one-parent check and composite organization foreign keys. This milestone therefore extends the application layer rather than changing the relationship model.
- Added migration 0008 with tenant/parent/date indexes and filtered kind indexes for lead and contact timelines.
- Added authenticated, organization-scoped timeline read/create routes for leads and contacts. Writes follow the record owner/manager policy; manager/admin-only assignment verifies the assignee is an active member of the same organization.
- Added a shared optimistic-version update route for lead/contact activities, including task completion/reopening, activity owner/creator updates and transactional audit events. Opportunity updates retain their separate team-aware permission path.
- Added lead and contact profile pages with a shared activity timeline UI, type filtering, pagination, subject/body editing and task completion/reopening. Directory entries link to their detail pages.
- Added API integration tests and a production-browser test for creating a lead email activity and a contact call activity. Verification passed on [GitHub Actions run 48582455122](https://github.com/shobhit75/ClientSphere/actions/runs/48582455122), on the exact PR head SHA: migration 0008, 30/30 API tests, API build, web typecheck/production build, 5/5 Playwright Chromium tests, Python tests and the npm audit gate (0 vulnerabilities). No production deployment is implied.


## Lead CSV import delivery (PR #8)
- Migration 0009 adds tenant-scoped import jobs, staged mapped rows, preview counts, import status and imported-lead references.
- The API parses bounded CSV content, maps columns explicitly, validates required names/email/lengths, detects exact normalized-email duplicates against existing leads and earlier rows in the file, and persists a reviewable preview.
- Commit is transactional and safe to repeat: a locked job status returns the stored result after the first commit; database uniqueness handles duplicate leads inserted concurrently between preview and commit.
- Each new lead and the import job receive audit events. The original CSV text and unmapped columns are not stored.
- The web page `/imports/leads` supports file selection, suggested/confirmed column mapping, preview counts, paginated row review and committing valid rows.
- Added integration and production-browser tests for quoted CSV parsing, validation, exact-email duplicate detection, tenant/owner boundaries, idempotency, audit, and preview-to-commit UI behavior. GitHub Actions run [48593452876](https://github.com/shobhit75/ClientSphere/actions/runs/48593452876) passed on implementation commit `7f829a9149bd96d11aababd59591e8fd2def38c7`: migration 0009, 34/34 API tests, API build, web typecheck/production build, 6/6 Playwright Chromium tests, Python tests and npm audit (0 vulnerabilities). No production deployment is implied.


## Opportunity lifecycle browser assurance (PR #9)
- Extended the production-browser fixture with a real sales manager, a representative-owned opportunity and explicit Qualification, Closed Won and Closed Lost stages.
- Added a browser workflow that closes the opportunity as won, verifies a representative cannot reopen it (including the `REOPEN_FORBIDDEN` API response), confirms the UI disables unavailable stages, reopens it as a manager, and then closes it as lost.
- The test asserts the persisted stage IDs and optimistic version sequence (1 → 2 → 3 → 4), not only the UI labels.
- The existing API integration suite tests the corresponding close/reopen transition rules and stale-version semantics. Verification passed on [GitHub Actions run 48596274907](https://github.com/shobhit75/ClientSphere/actions/runs/48596274907) at the documented PR head: 34/34 API tests, 7/7 Playwright Chromium tests (including this lifecycle workflow), production builds, Python tests and npm audit (0 vulnerabilities). No production deployment is implied.


## Sales reporting delivery (PR #10 candidate)
- Added authenticated `GET /api/v1/reports/sales` with validated 7/30/90/365-day windows and authorization derived from the active session.
- Migration 0010 adds tenant-scoped reporting indexes for lead and task time-window filters; weighted pipeline amounts are rounded to two decimal places.
- Managers/admins receive organization aggregates; representatives receive owned/shared opportunities, owned leads and assigned tasks. All queries are organization-scoped.
- Open pipeline value and probability-weighted value are grouped by currency. No unsupported cross-currency total is calculated.
- Added current pipeline stage distribution, all-time current closed-deal win rate, selected-window lead-status cohorts and task-completion cohorts. The response and UI state each metric's measurement basis rather than presenting current-state data as historical transitions.
- Added a Sales reports page and workspace navigation. Added API integration and production-browser tests for role scope, mixed currency and report navigation.
- Verification on exact PR head `566e1c00346e6494acc949b5d290184f83de7e8d`: [GitHub Actions run 48600952967](https://github.com/shobhit75/ClientSphere/actions/runs/48600952967) reports 37/37 API tests, 8/8 Playwright Chromium tests, 3/3 Python tests, migration, API build, web typecheck/production build and npm audit (0 vulnerabilities) all successful at the individual-step level. The GitHub aggregate run/check status still reported `in_progress` on the last API read despite every job step showing completed/success; no deployment is implied.


## Explainable lead scoring delivery (PR #11 candidate)
- Added FastAPI `POST /v1/leads/score` with strict Pydantic inputs, a maximum batch size of 100 and duplicate-ID rejection. Tenant IDs, names and raw emails are not accepted by the scoring schema.
- Added deterministic `rules-v1` scoring with seven visible factors (source, email availability, company, job title, status, recent activity and lead age). Each factor returns points, maximum points and a reason; contributions sum to a 0–100 score.
- Converted and unqualified records receive the `not_actionable` band regardless of their numeric score. The response explicitly says the rule score is not a trained/calibrated prediction and must not automate decisions about people.
- Added authenticated Express `POST /api/v1/leads/:leadId/score`. It selects the lead and 30-day activity count from the active organization, sends only non-identifying features to FastAPI, verifies the service response and unchanged lead timestamp, saves `leads.score`, and writes a `lead.scored` audit event.
- Added the lead-profile explanation panel and the Docker Compose service URL/health dependency.
- rification on implementation head `15bfc249b1fb83dfb5e0c7c45b36d08d9b9e004e`: [GitHub Actions run 48607029024](https://github.com/shobhit75/ClientSphere/actions/runs/48607029024) passed with 38/38 API tests, 9/9 Python tests, 8/8 Playwright Chromium tests, database migrations, API build, web typecheck/production build, Docker Compose validation and npm audit (0 vulnerabilities). No production deployment is implied.


## Workflow automation delivery (PR #13 candidate)

The first durable workflow automation slice is implemented on a branch stacked on import-history PR #12:
- Rule management is restricted to CRM admins and sales managers and is scoped to the active organization.
- Lead-created and lead-status-changed events are persisted transactionally, including leads committed through CSV imports.
- Conditions are validated against a closed field/operator schema and actions against an allowlist (create_task, set_lead_status).
- Delayed executions are stored in PostgreSQL; the API process polls due work, uses FOR UPDATE SKIP LOCKED, recovers stale leases and retries transient failures up to five times with capped exponential backoff.
- Execution history and audit events expose outcomes. Automation ancestry and a five-level depth ceiling prevent recursive status-update loops.
- Exact test and CI status will be recorded in PR #13 after the branch workflow completes. No deployment or third-party messaging integration is claimed.


## Assessment 08 first slice: external integration sandbox

- Add tenant-owned lead-capture and telephony webhook registrations, with one-time API keys stored only as SHA-256 hashes and manager/admin role checks.
- Require a provider event ID and deduplicate inbound events transactionally. Lead capture uses the existing organization-scoped email uniqueness rule and emits the current lead-created automation event; telephony call completion writes to the existing lead activity timeline.
- Add validated email and calendar outbox requests with organization-scoped idempotency keys. The current adapter is sandbox-only and records simulated acceptance without network delivery.
- Keep provider-specific OAuth/API credentials, signed vendor webhook protocols, production mail/calendar delivery, telephony provider setup and an integrations UI as explicit follow-up work.

### Signed webhooks and integrations management UI

- Verify webhook signatures over the exact raw request body with HMAC-SHA256 and a five-minute timestamp window. The server stores only the token hash and uses the presented one-time key to verify the signature.
- Expose endpoint create/disable and delivery history in the authenticated `/integrations` page; the one-time key is displayed only at creation.
- Cover signature mismatch and stale timestamp rejection in API tests and endpoint creation/sandbox queueing in browser E2E.
- Keep real email/calendar delivery and vendor-specific OAuth adapters separate until provider selection and credentials are available.