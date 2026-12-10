# Orion LMS Project 06 assessment traceability

The handbook defines 15 required assessments and 1,500 total points. Statuses below are evidence-based; partial modules are not marked complete.

| # | Mandatory assessment | Main evidence target | Current status |
|---|---|---|---|
| 01 | CRM frontend | Lead/contact/company profiles, relationship views, Kanban, opportunity, timeline, import wizard, dashboards | **In progress:** live lead, contact and company directories; multi-company contact links; opportunity Kanban/detail and team workflows; lead/contact profile routes with shared activity timelines, filters, paging, editing and task completion. PR #7 CI green: lead/contact API and Chromium browser evidence passed on run 48582455122. PR #8 adds CSV import mapping, validation, duplicate review and commit; browser workflow passed on run 48593452876. PR #10 adds the CRM sales dashboard UI (pipeline value by currency, stage distribution, closed-deal win rate, lead-status cohort and task completion). PR #11 adds an explainable lead-score panel on the lead profile. Exact-head run 48607029024 at SHA 15bfc24 passed: 38/38 API tests, 8/8 Playwright tests, 9/9 Python tests, migrations, API/web builds, typecheck and npm audit (0 vulnerabilities) |
| 02 | CRM backend APIs | CRUD/workflow APIs for CRM entities, imports and automation | **In progress:** lead/contact/company, pipeline/stage and opportunity APIs are implemented. PR #7 adds tenant-scoped lead/contact activity APIs; PR #8 adds tenant-scoped idempotent CSV import; PR #11 adds owner/manager-authorized lead scoring through the internal FastAPI service, persists the score and records an audit event. Exact-head PR #11 run 48607029024 passed 38/38 API tests. Automation remains |
| 03 | CRM relational model | Many-to-many relationships, opportunity teams, ownership, custom fields, dedupe, audit | **Foundation implemented:** tenant-aware schema, contact-company M:N, opportunity team join and role API, lead duplicate-email constraint, audit events, composite organization/pipeline/stage FK, opportunity optimistic versioning, activity creator attribution and activity versioning. Custom fields and deeper concurrency tests remain |
| 04 | CRM access control | Organization/team roles, ownership, sharing, field rules and audit | **Foundation implemented:** organization memberships, server-side role resolution, owner-aware lead/contact edits, persisted revocable sessions, organization-scoped opportunity visibility, owner/editor/collaborator permissions and manager/owner-controlled team membership. Broader field-level permissions remain |
| 05 | Python lead processing | CSV import, normalization, duplicate candidates, explainable scoring | **In progress:** PR #11 adds strict batch input, deterministic rules-v1 scoring, seven factor explanations, unknown-source baseline behavior, and non-actionable handling for converted/unqualified leads. Exact-head CI passed 9/9 Python tests. Deterministic normalization and duplicate-candidate generation remain |
| 06 | FastAPI sales intelligence | Conversion, velocity, forecast and lead-priority analytics | **In progress:** token-protected pipeline summary plus stateless, deterministic explainable lead scoring. PR #11 accepts no tenant IDs, names or raw email addresses. Exact-head CI passed 9/9 Python tests. Historical conversion calibration and further forecast/velocity analytics remain |
| 07 | Workflow automation engine | Triggers, conditions, actions, delays, retries, history, loop guard | **In progress (PR #13 candidate):** tenant-scoped lead-created and lead-status-changed triggers; bounded condition evaluation; allowlisted task-creation and lead-status actions; durable PostgreSQL event/execution queue; delayed scheduling; five-attempt exponential backoff; execution history; worker leases with SKIP LOCKED; ancestry/depth loop protection. API, browser and retry verification pending. Email/calendar and additional activity/opportunity triggers remain out of scope for this first slice. |
| 08 | CRM external integrations | Email/calendar sandbox, telephony and lead capture | **First integration slice implemented (PR #14):** tenant-scoped lead capture and telephony webhooks; hashed one-time keys; provider-event replay protection; timestamped HMAC-SHA256 verification over raw JSON bytes with five-minute skew limit; audit events and automation event emission; email/calendar sandbox outbox; authenticated integrations UI for webhook management, one-time key display and sandbox delivery history. Vendor OAuth/API adapters and real delivery remain out of scope. |
| 09 | Docker CRM stack | UI, API, intelligence, PostgreSQL, Redis and workers | **Foundation implemented:** Compose services, health checks for dependencies, secret externalization and Compose config validation in CI. Full container runtime and worker service verification remain |
| 10 | Git collaboration | Branches, PR review, protected branches, owners and migrations | CI workflow committed; branch protection, CODEOWNERS and review rules pending |
| 11 | CRM CI/CD | Quality checks, tests, scans, image, staging and rollback | **CI green (run 48576494844):** locked npm install, 0 npm audit vulnerabilities, Compose validation, API tests/build, Next typecheck/production build, Playwright Chromium E2E and Python tests. Image publishing, staging and rollback remain |
| 12 | CRM test strategy | Duplicate data, integrity, permissions, transitions, retries, concurrency and imports | **Previously CI-verified (run 48576494844):** 26 API tests and four Playwright tests cover CRM authentication, tenant/role rules, opportunity workflow, activity concurrency and team assignment. PR #7's latest CI run 48582455122 passed 30/30 API tests and 5/5 Chromium browser tests. Added tests cover lead/contact timeline tenant isolation, permissions, manager assignment, paging/filtering, audit, optimistic conflicts and lead/contact profile flows. PR #8 CI green on run 48593452876: 34/34 API tests, 6/6 Chromium browser tests, Python tests, production builds and 0 npm audit vulnerabilities. Added coverage includes CSV parsing/validation, tenant and owner boundaries, duplicate handling, idempotent commit and preview-to-commit UI. Broader automation/security scenarios remain PR #9 CI green on run 48596274907: 34/34 API tests and 7/7 Playwright Chromium tests. The new browser scenario covers close-won, representative-denied reopen, manager reopen, close-lost and persisted version transitions. PR #10 adds reporting assertions for organization/owner/team scope, mixed currencies, lead/task cohorts and manager/representative browser rendering. PR #11 adds scoring validation, contribution arithmetic, owner/tenant boundary checks and a profile explanation browser scenario. Exact-head run 48607029024 passed 38/38 API, 9/9 Python and 8/8 Playwright tests. Exact-head run 48600952967 at SHA 566e1c0 shows 37/37 API tests and 8/8 Playwright passed, plus 3/3 Python tests, builds, migration and npm audit zero vulnerabilities; aggregate GitHub run status was still in_progress at last read. |
| 13 | CRM API documentation | OpenAPI and Postman for CRM and webhook APIs | Pending |
| 14 | CRM production deployment | Secure hosted multi-tenant CRM, HTTPS, backups and monitoring | Pending; no hosted production environment claimed |
| 15 | CRM incident simulation | Reproduce, investigate, repair, regression test and RCA | Pending |


## Import history and retention delivery (PR #12 candidate)

- Added a dedicated import history screen and link from the CSV import wizard.
- Added tenant-level import row-data retention settings: default 90 days, configurable from 30 to 365 days by CRM admins and sales managers.
- Added expired-data counts and an explicit, confirmed purge operation. It deletes preview-row payloads and duplicate details while keeping import summaries, committed results, audit events and already-created leads.
- Expired previews cannot be committed or re-opened with their row data. Committed results remain available as historical summaries.
- Added integration coverage for role checks, tenant isolation, invalid policy values, expired previews, row-data deletion and imported-lead preservation.
- Cleanup is currently manager-triggered; automatic scheduled execution is not claimed.


## Workflow automation delivery (PR #13 candidate)

- Added manager-controlled, tenant-scoped automation definitions with optimistic version checks.
- Supported triggers in this delivery: lead.created and lead.status_changed. Events from standard lead creation, lead status updates and CSV import commits enter the durable queue in the same transaction as their source change.
- Supported conditions: status equals/not-equals, source equals/not-equals/contains, and company-presence equals/not-equals. Conditions are combined with AND logic and are limited to eight per rule.
- Supported actions: create a task assigned to the lead owner, or set the lead status. No arbitrary SQL, external HTTP, email, shell or model-generated tool actions are accepted.
- Delays are persisted as run_after timestamps. A database worker polls due executions, coordinates concurrent API replicas with row locks and SKIP LOCKED, and recovers stale worker leases.
- Failed executions retry with capped exponential backoff and a maximum of five attempts. Execution history records status, attempts, last error and result.
- Status-changing actions propagate an ancestry path. A rule already present in the path is not scheduled again, and the maximum chain depth is five.
- This is the first CRM automation slice, not the full assessment: contact/opportunity/activity triggers, richer boolean condition groups, external integrations, human approvals and a dedicated worker container remain future work.

## Cross-assessment AI and agentic evidence

The handbook also requires AI/agentic evidence across relevant assessment areas: provider abstraction, prompt/version management, embeddings and tenant-aware retrieval, authorization and prompt-injection tests, deterministic evaluation, bounded agent state, tool allowlists, human approval, cost/latency monitoring and incident recovery. A basic chat UI alone does not meet those requirements.

Every assessment needs code evidence, tests, documentation and a demonstration. A feature is not complete only because a route or UI placeholder exists.


## External integration sandbox delivery (PR #14 candidate)

- Added migration 0013 for tenant-owned webhook registrations, idempotent inbound event receipts and a durable email/calendar outbox.
- Manager/admin endpoints create lead-capture or telephony webhook credentials. The random key is shown once; only its SHA-256 hash is persisted. The API logger redacts the key header.
- Inbound requests require both an integration key and stable provider event ID. Replayed provider IDs return the stored result without creating a second lead or call activity.
- Lead-capture events create organization-owned leads, normalize the email for duplicate detection, record audit metadata and enqueue the existing lead-created automation event. Duplicate email submissions are recorded as ignored rather than silently merged.
- Telephony call.completed events create a call activity against a lead in the same organization. Foreign-tenant or unknown lead IDs are rejected.
- Email and calendar requests are validated and enqueued with organization-scoped idempotency keys. The worker writes a sandbox receipt and audit record; it never sends email or calendar invitations.
- CI evidence will be added only after the exact branch-head workflow completes.

## Signed webhook verification and integrations UI (PR #14 follow-up)

- Captures exact inbound JSON bytes before Express parses the request body.
- Verifies `X-Webhook-Signature: sha256=<hex>` using HMAC-SHA256 over `<unix-seconds>.<raw-body>` and the one-time integration key.
- Rejects signatures outside a five-minute clock-skew window and compares digest bytes using a constant-time comparison.
- Adds invalid-signature and stale-timestamp API assertions.
- Adds authenticated `/integrations` page for endpoint creation, enable/disable, one-time key display/signing instructions, email/calendar sandbox queueing and tenant-scoped delivery history.
- Adds browser workflow for creating a webhook and successfully queuing a sandbox email delivery.
- No production email/calendar provider is connected. No third-party vendor credentials or deployment are claimed.