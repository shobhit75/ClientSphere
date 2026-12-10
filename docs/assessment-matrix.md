# Orion LMS Project 06 assessment traceability

The handbook defines 15 required assessments and 1,500 total points. Statuses below are evidence-based; partial modules are not marked complete.

| # | Mandatory assessment | Main evidence target | Current status |
|---|---|---|---|
| 01 | CRM frontend | Lead/contact/company profiles, relationship views, Kanban, opportunity, timeline, import wizard, dashboards | **In progress:** live lead, contact and company directories; multi-company contact links; opportunity Kanban/detail and team workflows; lead/contact profile routes with shared activity timelines, filters, paging, editing and task completion. PR #7 CI green: lead/contact API and Chromium browser evidence passed on run 48582455122. PR #8 adds CSV import mapping, validation, duplicate review and commit; sales dashboards remain |
| 02 | CRM backend APIs | CRUD/workflow APIs for CRM entities, imports and automation | **In progress:** lead/contact/company, pipeline/stage and opportunity APIs are implemented. Opportunity activities are CI-verified; PR #7 adds tenant-scoped lead/contact activity list/create/update endpoints, manager-only assignment, optimistic versions, audit events and query indexes. PR #7 CI green on run 48582455122. PR #8 adds tenant-scoped import preview and commit APIs with durable jobs/idempotency; automation remains |
| 03 | CRM relational model | Many-to-many relationships, opportunity teams, ownership, custom fields, dedupe, audit | **Foundation implemented:** tenant-aware schema, contact-company M:N, opportunity team join and role API, lead duplicate-email constraint, audit events, composite organization/pipeline/stage FK, opportunity optimistic versioning, activity creator attribution and activity versioning. Custom fields and deeper concurrency tests remain |
| 04 | CRM access control | Organization/team roles, ownership, sharing, field rules and audit | **Foundation implemented:** organization memberships, server-side role resolution, owner-aware lead/contact edits, persisted revocable sessions, organization-scoped opportunity visibility, owner/editor/collaborator permissions and manager/owner-controlled team membership. Broader field-level permissions remain |
| 05 | Python lead processing | CSV import, normalization, duplicate candidates, explainable scoring | Pending |
| 06 | FastAPI sales intelligence | Conversion, velocity, forecast and lead-priority analytics | **Foundation implemented:** token-protected deterministic pipeline summary and tested assumptions. Expanded CRM-backed metrics remain |
| 07 | Workflow automation engine | Triggers, conditions, actions, delays, retries, history, loop guard | Pending |
| 08 | CRM external integrations | Email/calendar sandbox, telephony and lead capture | Pending; no live third-party connection claimed |
| 09 | Docker CRM stack | UI, API, intelligence, PostgreSQL, Redis and workers | **Foundation implemented:** Compose services, health checks for dependencies, secret externalization and Compose config validation in CI. Full container runtime and worker service verification remain |
| 10 | Git collaboration | Branches, PR review, protected branches, owners and migrations | CI workflow committed; branch protection, CODEOWNERS and review rules pending |
| 11 | CRM CI/CD | Quality checks, tests, scans, image, staging and rollback | **CI green (run 48576494844):** locked npm install, 0 npm audit vulnerabilities, Compose validation, API tests/build, Next typecheck/production build, Playwright Chromium E2E and Python tests. Image publishing, staging and rollback remain |
| 12 | CRM test strategy | Duplicate data, integrity, permissions, transitions, retries, concurrency and imports | **Previously CI-verified (run 48576494844):** 26 API tests and four Playwright tests cover CRM authentication, tenant/role rules, opportunity workflow, activity concurrency and team assignment. PR #7's latest CI run 48582455122 passed 30/30 API tests and 5/5 Chromium browser tests. Added tests cover lead/contact timeline tenant isolation, permissions, manager assignment, paging/filtering, audit, optimistic conflicts and lead/contact profile flows. PR #8 adds CSV parsing/import validation, tenant boundaries, duplicate handling, idempotent commit and preview-to-commit browser coverage; broader automation/security scenarios remain (PR #8 CI pending) |
| 13 | CRM API documentation | OpenAPI and Postman for CRM and webhook APIs | Pending |
| 14 | CRM production deployment | Secure hosted multi-tenant CRM, HTTPS, backups and monitoring | Pending; no hosted production environment claimed |
| 15 | CRM incident simulation | Reproduce, investigate, repair, regression test and RCA | Pending |

## Cross-assessment AI and agentic evidence

The handbook also requires AI/agentic evidence across relevant assessment areas: provider abstraction, prompt/version management, embeddings and tenant-aware retrieval, authorization and prompt-injection tests, deterministic evaluation, bounded agent state, tool allowlists, human approval, cost/latency monitoring and incident recovery. A basic chat UI alone does not meet those requirements.

Every assessment needs code evidence, tests, documentation and a demonstration. A feature is not complete only because a route or UI placeholder exists.
