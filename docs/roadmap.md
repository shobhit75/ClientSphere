# Delivery roadmap

## Current milestone: CRM foundation, identity, leads and relationship directory

Implemented and pushed to main:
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
- Docker Compose for PostgreSQL, Redis, API, web and intelligence; .dockerignore, local-only port binding and environment-based secrets.
- CI for Compose config, Postgres migration, API integration tests, API TypeScript build, web typecheck/build and Python tests.

Verification evidence:
- Latest current-main workflow run: GitHub Actions run 48138219669 completed successfully.
- It passed Compose config validation, migration, API integration tests (including revocable sessions, contact-company M:N, cross-tenant reads and atomic rollback), API build, web typecheck, Next.js production build and FastAPI tests.
- This verifies the checks listed above. It does not prove full Compose runtime, real external integrations, load/security certification or production deployment.

- Mail automation: per-user Gmail sender (encrypted app password), one-off and daily/weekly/monthly/yearly scheduled email, claim-based scheduler with bounded retries, delivery history, cron trigger endpoint and web tab. See [docs/mail-automation.md](mail-automation.md).

## Next concrete milestone: pipeline and opportunity workflow

1. Add organization-scoped pipeline and stage APIs, with database enforcement that an opportunity's stage belongs to the selected pipeline.
2. Add opportunity create/list/detail/update APIs and opportunity team member management.
3. Build a pipeline Kanban view that changes stages through server-validated transitions.
4. Add activity timeline and task/call/email/meeting records for leads, contacts and opportunities.
5. Add tests for tenant isolation, stage transition validity, opportunity team permissions and concurrent edits.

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
