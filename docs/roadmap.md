# Delivery roadmap

## Current milestone: foundation and CRM lead vertical slice

Implemented in the initial repository baseline:
- Workspace layout for Next.js, Express and FastAPI.
- PostgreSQL schema for organizations, memberships, leads, contacts, companies, contact-company relationships, pipelines, opportunities, opportunity team members, activities and audit events.
- Initial server-side authentication path with HttpOnly session cookie and database membership revalidation.
- Organization-scoped lead CRUD endpoints, duplicate-email constraint and transactional audit events.
- CRM workspace UI with sign-in, lead list, create lead and status update.
- Deterministic FastAPI sales-summary endpoint protected by a service token.
- Docker Compose and CI definitions.

Verification status:
- Source has been committed to GitHub.
- CI is pending until GitHub Actions executes the workflow.
- Browser flow, Compose startup, migration replay, cross-tenant tests, refresh token rotation and production deployment are not yet verified.

## Next milestones

1. Complete Assessment 01 UI: contact/company profiles, relationship graph, opportunity detail, pipeline Kanban, activity timeline, import wizard and dashboard charts. Add browser E2E tests.
2. Expand Assessment 02 APIs for contacts, companies, opportunities, activities, pipelines, imports and automation rules.
3. Complete Assessment 03 relational integrity, deduplication, concurrent edits and audit coverage.
4. Complete Assessment 04 organization/team roles, sharing, field restrictions and access audit, including refresh/revocation.
5. Build Python lead import normalization, candidate matching and explainable scoring.
6. Expand FastAPI conversion, velocity and forecast analytics with reproducible benchmark data.
7. Add workflow automation with delayed jobs, idempotency, bounded retries and loop detection.
8. Add sandbox email/calendar, telephony webhook and lead-capture integrations.
9. Complete secure Docker runtime and operational profiles.
10. Add branch/PR rules, CODEOWNERS and migration review workflow.
11. Add CI quality gates, dependency/security scans, staging and rollback.
12. Expand unit/API/E2E/security/concurrency/failure tests.
13. Publish versioned OpenAPI and Postman collection.
14. Deploy with TLS, private database, backups and monitoring.
15. Run incident drills and publish RCAs plus regression tests.

AI/agentic extensions are tracked alongside the related milestones: provider abstraction, grounded retrieval, tenant-aware ingestion, evaluation datasets, authorized tool calling, human approvals, prompt versioning and AI incident response. They must remain optional so CRM workflows continue when model services are unavailable.
