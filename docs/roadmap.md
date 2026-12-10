# Delivery roadmap

## Current milestone: CRM foundation and initial pipeline/stage API layer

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
- Docker Compose for PostgreSQL, Redis, API, web and intelligence; .dockerignore, local-only port binding and environment-based secrets.
- CI for Compose config, Postgres migration, API integration tests, API TypeScript build, web typecheck/build and Python tests.

Verification evidence:
- GitHub Actions run [48552177995](https://github.com/shobhit75/ClientSphere/actions/runs/48552177995) completed successfully for the pipeline/stage API branch.
- It passed Compose config validation, all four PostgreSQL migrations, API integration tests (including revocable sessions, contact-company M:N, cross-tenant pipeline reads/writes, role restrictions, stage lifecycle checks and the composite pipeline/stage foreign key), API TypeScript build, web typecheck/build and FastAPI tests.
- This verifies the CI checks listed above. It does not prove a production deployment, live external integrations, load/security certification or a full runtime/worker drill.

## Next concrete milestone: opportunity workflow and pipeline board

1. Add opportunity create/list/detail/update APIs and opportunity team member management.
2. Ensure opportunity create/update validates that its pipeline and stage are active and the stage belongs to that exact pipeline and organization.
3. Add server-validated stage transitions, including closed-won/closed-lost and invalid-transition rules.
4. Build the pipeline Kanban view with optimistic UI updates and rollback on API failure.
5. Add concurrency/conflict tests for opportunity edits, team permissions and stage transitions.
6. Add activity timeline and task/call/email/meeting records linked to leads, contacts and opportunities.

## Remaining assessment milestones

- Complete Assessment 01 with opportunity detail, timeline, import wizard and sales dashboards.
- Complete Assessment 02 with pipelines, opportunities, activities, imports and automation APIs.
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
