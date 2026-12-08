# Orion LMS Project 06 assessment traceability

The handbook defines 15 required assessments and 1,500 total points. Items marked pending are not claimed as complete.

| # | Mandatory assessment | Main evidence target | Status |
|---|---|---|---|
| 01 | CRM frontend | Lead/contact/company profiles, relationships, Kanban, opportunity, timeline, import wizard, dashboard | In progress: initial lead workspace |
| 02 | CRM backend APIs | CRUD/workflow APIs for CRM entities and imports | In progress: lead API |
| 03 | CRM relational model | Many-to-many relationships, teams, custom fields, dedupe, audit | Foundation schema committed; tests pending |
| 04 | CRM access control | Tenant/team roles, ownership, sharing, field rules, audit | Initial tenant membership and lead owner check |
| 05 | Python lead processing | CSV import, normalization, duplicate candidates, explainable scoring | Pending |
| 06 | FastAPI sales intelligence | Conversion, velocity, forecast and priority analytics | Initial deterministic summary endpoint |
| 07 | Workflow automation engine | Triggers, conditions, actions, delays, retries, history, loop guard | Pending |
| 08 | CRM external integrations | Email/calendar sandbox, telephony and lead capture | Pending |
| 09 | Docker CRM stack | UI, API, intelligence, PostgreSQL, Redis and workers | Compose baseline committed; runtime verification pending |
| 10 | Git collaboration | Branches, PR review, protected branches, owners and migrations | CI baseline committed; repository rules pending |
| 11 | CRM CI/CD | Quality checks, tests, scans, image, staging and rollback | Initial test/build CI committed; run pending |
| 12 | CRM test strategy | Duplicate data, integrity, permissions, transitions, retries, concurrency and imports | Initial API test suite committed; expansion pending |
| 13 | CRM API documentation | OpenAPI and Postman for CRM and webhook APIs | Pending |
| 14 | CRM production deployment | Secure hosted multi-tenant CRM, HTTPS, backups and monitoring | Pending |
| 15 | CRM incident simulation | Reproduce, investigate, repair, regression test and RCA | Pending |

## Cross-assessment AI and agentic evidence

The handbook also requires AI/agentic evidence across relevant assessment areas: provider abstraction, prompt/version management, embeddings and tenant-aware retrieval, authorization and prompt-injection tests, deterministic evaluation, bounded agent state, tool allowlists, human approval, cost/latency monitoring and incident recovery. A basic chat UI alone does not meet those requirements.

Every assessment needs code evidence, tests, documentation and a demonstration. A feature is not complete only because a route or UI placeholder exists.
