# Orion LMS Project 06 assessment traceability

The handbook defines 15 required assessments and 1,500 total points. Statuses below are evidence-based; partial modules are not marked complete.

| # | Mandatory assessment | Main evidence target | Current status |
|---|---|---|---|
| 01 | CRM frontend | Lead/contact/company profiles, relationship views, Kanban, opportunity, timeline, import wizard, dashboards | **In progress:** live lead, contact and company directories; create forms; multi-company contact linking; opportunity Kanban and detail UI (frontend CI pending on PR #4). Import wizard and sales dashboards remain; activity timeline and scoped team member picker are implemented, with latest CI verification pending |
| 02 | CRM backend APIs | CRUD/workflow APIs for CRM entities, imports and automation | **In progress:** lead/contact/company and pipeline/stage endpoints plus opportunity list/create/detail/update and team membership APIs are implemented. Opportunity activities (task/call/email/meeting/note), versioned task updates and scoped team-candidate search are implemented and CI-verified. Lead/contact activity association, imports and automation remain |
| 03 | CRM relational model | Many-to-many relationships, opportunity teams, ownership, custom fields, dedupe, audit | **Foundation implemented:** tenant-aware schema, contact-company M:N, opportunity team join and role API, lead duplicate-email constraint, audit events, composite organization/pipeline/stage FK, opportunity optimistic versioning, activity creator attribution and activity versioning. Custom fields and deeper concurrency tests remain |
| 04 | CRM access control | Organization/team roles, ownership, sharing, field rules and audit | **Foundation implemented:** organization memberships, server-side role resolution, owner-aware lead/contact edits, persisted revocable sessions, organization-scoped opportunity visibility, owner/editor/collaborator permissions and manager/owner-controlled team membership. Broader field-level permissions remain |
| 05 | Python lead processing | CSV import, normalization, duplicate candidates, explainable scoring | Pending |
| 06 | FastAPI sales intelligence | Conversion, velocity, forecast and lead-priority analytics | **Foundation implemented:** token-protected deterministic pipeline summary and tested assumptions. Expanded CRM-backed metrics remain |
| 07 | Workflow automation engine | Triggers, conditions, actions, delays, retries, history, loop guard | Pending |
| 08 | CRM external integrations | Email/calendar sandbox, telephony and lead capture | Pending; no live third-party connection claimed |
| 09 | Docker CRM stack | UI, API, intelligence, PostgreSQL, Redis and workers | **Foundation implemented:** Compose services, health checks for dependencies, secret externalization and Compose config validation in CI. Full container runtime and worker service verification remain |
| 10 | Git collaboration | Branches, PR review, protected branches, owners and migrations | CI workflow committed; branch protection, CODEOWNERS and review rules pending |
| 11 | CRM CI/CD | Quality checks, tests, scans, image, staging and rollback | **Initial CI green:** Node/API integration and builds, Next typecheck/build, Python tests, Compose validation. Security scans, image publishing, staging and rollback remain |
| 12 | CRM test strategy | Duplicate data, integrity, permissions, transitions, retries, concurrency and imports | **Initial tests green:** auth/session revocation, lead validation/duplicates, contact-company M:N, transactional rollback, pipeline/stage tenant isolation, opportunity tenant/role/team rules, stage transitions, optimistic concurrency, activity ownership/visibility, task completion conflicts and scoped team candidate search. Broader import/automation/security/E2E suites remain |
| 13 | CRM API documentation | OpenAPI and Postman for CRM and webhook APIs | Pending |
| 14 | CRM production deployment | Secure hosted multi-tenant CRM, HTTPS, backups and monitoring | Pending; no hosted production environment claimed |
| 15 | CRM incident simulation | Reproduce, investigate, repair, regression test and RCA | Pending |

## Cross-assessment AI and agentic evidence

The handbook also requires AI/agentic evidence across relevant assessment areas: provider abstraction, prompt/version management, embeddings and tenant-aware retrieval, authorization and prompt-injection tests, deterministic evaluation, bounded agent state, tool allowlists, human approval, cost/latency monitoring and incident recovery. A basic chat UI alone does not meet those requirements.

Every assessment needs code evidence, tests, documentation and a demonstration. A feature is not complete only because a route or UI placeholder exists.
