# ClientSphere Master Engineering Roadmap

> **Purpose:** Evolve ClientSphere into an enterprise-style customer and operations platform and a credible engineering portfolio demonstrating full-stack development, backend design, data integrity, automation, analytics, governed AI, quality engineering, cloud operations and enterprise integration.
>
> **Planning document only:** Listed technologies and capabilities are targets, not claims of current implementation. The live delivery status remains in [roadmap.md](roadmap.md), and the 15-assessment evidence remains in [assessment-matrix.md](assessment-matrix.md).

## 1. Product direction

ClientSphere should evolve from a CRM into an **Enterprise Customer and Operations Platform**. It connects customer records to sales execution, service operations, workflow automation, business intelligence and carefully governed AI assistance.

The connected business story is:

1. A prospect enters through a website, import or integration.
2. A salesperson qualifies the lead, links it to a company and converts it into an opportunity.
3. Activities, tasks, meetings, notes and documents create a traceable customer history.
4. A won deal triggers onboarding, billing hand-off and support setup.
5. Sales, support and operations teams work from the same authorized customer context.
6. Managers see sales, service and operational performance in dashboards.
7. AI summarizes, retrieves and recommends using authorized records; consequential writes require human approval.
8. Integrations synchronize external systems without creating competing sources of truth.

**Product boundary:** build connected workflows and the platform capabilities needed to run them. Do not rebuild WordPress, Shopify, Salesforce, ServiceNow, ERP or HRMS inside ClientSphere. Connect to them through bounded adapters.

## 2. Engineering principles and architecture

### 2.1 Preserve a coherent core

The repository currently uses:

- **Web:** Next.js App Router, React, TypeScript and Tailwind CSS.
- **Business API:** Express REST API, Zod validation and PostgreSQL access.
- **Intelligence:** FastAPI/Pydantic for analytics and later Python data/ML workloads.
- **System of record:** PostgreSQL.
- **Queue/cache:** Redis; queued work must be idempotent.
- **Local environment and CI:** Docker Compose and GitHub Actions.

Preserve these decisions unless a measured technical reason justifies a change. Avoid framework rewrites merely to add another technology to a skills list.

### 2.2 Target logical architecture

~~~text
Web app (Next.js)          Mobile companion (React Native)
        |                              |
        +-------- authenticated APIs --+
                       |
               Express API boundary
                       |
       +---------------+----------------+
       |               |                |
   CRM / Sales     Service Desk     Workflow Engine
       |               |                |
       +---------------+----------------+
                       |
          PostgreSQL (authoritative data)
             |          |          |
           Redis     Object      pgvector
          queues     storage     (when needed)
             |
       Background workers
             |
       Integration adapters ---- External systems
             |
       FastAPI intelligence / AI provider boundary

Cross-cutting: tenant isolation, RBAC/ABAC, audit trail,
OpenAPI, automated tests, observability, CI/CD and backups.
~~~

Use a **modular monolith first**. Keep module boundaries clear inside the API and workers. Extract a service only for a concrete reason: independent scaling, deployment ownership, failure isolation, a distinct runtime or a stable team boundary. FastAPI remains separate because Python analytics/ML is a distinct workload, not because every feature needs a microservice.

### 2.3 Data ownership

- PostgreSQL is authoritative for users, organizations, memberships, CRM entities, opportunities, activities, service records, workflow definitions, approvals and audit events.
- The browser never connects directly to PostgreSQL or Redis.
- Redis is transport/cache, not the permanent business record.
- External adapters store source-system IDs and synchronization state; they do not silently replace ClientSphere domain identity.
- AI outputs are proposals with provenance, not authoritative CRM facts.
- Documents belong in object storage; metadata, ownership and access rules remain in PostgreSQL.
- Every tenant-owned query, job, search, embedding and integration operation carries an organization boundary.

### 2.4 Front-end decisions

**Primary:** TypeScript, React, Next.js, Tailwind CSS, accessible HTML, responsive design.

**Add when justified:** TanStack Query for server state, Zustand for local cross-page client state, React Hook Form and Zod for forms, Storybook for reusable components, and Playwright for critical journeys.

Use server state for fetched CRM records and mutation lifecycle; use client state for transient UI state such as open panels, filters not encoded in the URL, and multi-step form progress. Do not mirror the same record in multiple state stores.

Angular and Vue are useful market skills, but belong in small comparison labs or separate projects. Rebuilding ClientSphere in three front-end frameworks adds maintenance rather than product value.

### 2.5 Backend and API decisions

**Primary:** Node.js, TypeScript and Express for business commands/queries; Python and FastAPI for analytics/ML.

Add explicit API versioning, OpenAPI, consistent error contracts, pagination, validation, rate limits, idempotency keys, webhook signing, request correlation IDs and structured logs. Use a transactional outbox when a database change must reliably publish an event. Use bounded retries, dead-letter handling and replay controls for background work.

JWT/session strategy, RBAC and resource-level authorization remain server-owned. Introduce ABAC-style conditions where real policies need attributes such as owner, region, data classification or account tier.

Java/Spring Boot and .NET are optional enterprise-service exercises, not additional implementations of the same CRM core. PHP/Laravel and Go are separate labs only when a target role requires them.

### 2.6 Data and storage

- **PostgreSQL:** primary relational database; transactions, constraints, indexes, query plans, isolation, migrations and backup/restore.
- **Redis:** queues, cache, rate-limit support and short-lived coordination; define eviction and persistence expectations.
- **Object storage:** attachments and exports with signed URLs, retention and malware scanning.
- **pgvector:** add when semantic retrieval is introduced and its evaluation justifies vector search.
- **MongoDB:** optional document-modeling comparison lab; not a second source of truth for CRM entities.

## 3. Delivery phases

Phases are ordered by dependency. Each phase must produce code, tests, documentation and demonstrable evidence. Cross-cutting security and automated testing start in Phase 0; they are not postponed until the end.

### Phase 0 — Protect and complete the CRM foundation

**Current phase.** The live delivery roadmap records organization-aware identity and sessions, lead/contact/company workflows, contact-company many-to-many relationships, deterministic FastAPI sales summaries, Compose and CI. It records workflow run 48138219669 as successful and explicitly notes that this does not prove production deployment, security certification or real external integrations.

**Tasks**
- Keep migrations safely forward-compatible and document recovery.
- Preserve organization scoping and composite relationship constraints.
- Complete consistent API error, pagination and validation contracts.
- Add request IDs and structured audit context.
- Document local setup, environment variables, service boundaries and data ownership.
- Confirm tests run from a clean checkout with documented prerequisites.

**Acceptance evidence**
- A user in organization A cannot read or mutate organization B records through any API route.
- A contact linked to multiple companies cannot link to another tenant's company; a failed multi-link operation leaves no partial rows.
- Session revocation and disabled membership are enforced on the next protected request.
- Migrations work against an empty test database and the suite is reproducible from a clean checkout.
- CI results are linked from the delivery roadmap; untested capabilities are not marked verified.

### Phase 1 — Sales execution: pipelines, opportunities and activity timeline

**This is the next implementation phase already named in roadmap.md.**

**Modules and tasks**
1. Pipeline and stage APIs with organization ownership, ordering, active/closed states and constrained transitions.
2. Opportunity APIs: create, list, detail, edit, amount, currency, close date, probability, owner, source and linked account/contact.
3. Opportunity team membership and permission rules.
4. Kanban board with server-validated stage changes and optimistic UI rollback on failure.
5. Activity timeline for calls, meetings, emails, notes and tasks linked to leads, contacts, companies and opportunities.
6. Task due dates, assignment, status, reminders and overdue views.
7. CSV import wizard with preview, field mapping, validation errors, deduplication candidates and explicit commit.
8. Sales dashboards for pipeline value, stage aging, conversion and activity completion.

**Acceptance evidence**
- A stage cannot be used by an opportunity unless it belongs to that opportunity's pipeline and organization.
- Invalid stage transitions are rejected by the API even when a client bypasses the UI.
- Opportunity team membership follows the documented role/permission policy.
- Concurrent updates detect conflicts rather than silently overwriting another user's work.
- Import preview performs no writes; commit reports created, updated, skipped and rejected rows with stable reasons.
- Playwright covers create lead → qualify → convert → create opportunity → move stage → add activity → verify timeline.

### Phase 2 — Customer 360 and service operations

**Modules and tasks**
- Unified customer workspace joining authorized company, contact, lead, opportunity, task, activity, document and support context.
- Support case/ticket lifecycle: queue, priority, status, assignee, category, SLA clock, internal notes and customer-visible responses.
- Ownership, team assignment, escalation and hand-off history.
- Knowledge articles and searchable internal help content with publication status and access scope.
- Customer onboarding checklist linked to a won opportunity.
- Document metadata, versioning, access control and retention rules.
- Service metrics: first response, time to resolution, backlog, reopen rate and SLA breach.

**Acceptance evidence**
- Customer 360 assembles authorized records; a missing relationship does not leak or fabricate data.
- Support agents access only cases permitted by organization/team policy.
- Every status, assignment, priority and SLA-impacting change is audited with actor and timestamp.
- SLA calculations have deterministic tests for business hours, time zones, paused states and reopened cases.
- A won opportunity creates an onboarding checklist exactly once even when the triggering event is delivered more than once.

### Phase 3 — Workflow automation and integration foundation

**Modules and tasks**
- Workflow definition: trigger, condition, action, delay, owner, version and activation state.
- Initial triggers: lead created/updated, opportunity stage changed, ticket escalated, task overdue and onboarding milestone completed.
- Actions: assign owner, create task, update an allowed field, send sandbox notification and request approval.
- BullMQ/Redis workers with idempotency, bounded retries, backoff, dead-letter handling and execution history.
- Transactional outbox for reliable event publication after database commits.
- Signed inbound webhooks, replay protection, rate limits and delivery logs.
- Integration adapter contract: credential reference, external IDs, synchronization cursor, last-success time, error state and manual resync.
- First sandbox connectors: email/calendar and one lead-capture source. Use mock/sandbox credentials first; add real providers only after security and consent review.

**Acceptance evidence**
- Re-delivering the same event cannot create duplicate tasks, onboarding checklists or external notifications.
- A worker crash after receiving a job does not lose the business event; retry/replay behavior is tested.
- Failed deliveries are visible with bounded retry count and a safe manual replay path.
- Invalid webhook signatures, expired timestamps and replayed IDs are rejected.
- Workflow loops and unbounded fan-out are prevented by limits and cycle detection.
- Redis unavailability degrades asynchronous work safely; core CRM endpoints do not falsely report background work as completed.

### Phase 4 — Data engineering, analytics and BI

**Modules and tasks**
- Python ingestion/normalization jobs for CRM exports and permitted external sources.
- Data quality rules: schema validation, deduplication candidates, null/format checks, reconciliation and lineage.
- Separate operational queries from analytics workloads; introduce reporting tables or materialized views only when measurement requires them.
- KPI definitions with owner, formula, grain, filters, time zone and refresh cadence.
- FastAPI sales intelligence expanded to conversion, velocity, forecast and lead-priority metrics.
- Export controls, saved reports and scheduled reports.
- Build a Power BI dashboard as the first BI portfolio artifact; Tableau/Qlik can remain comparison labs.
- Document ETL/ELT decisions, refresh failures, backfill and data correction.

**Acceptance evidence**
- Each metric has a documented formula and test fixtures; dashboard totals reconcile to source records for a defined sample.
- Every analytics request is tenant-scoped and aggregate results cannot reveal another tenant's data.
- Data jobs are restartable and produce rejected-row reports rather than silently dropping malformed records.
- A backfill can be rerun without duplicate facts.
- Dashboard screenshots, sample datasets, metric definitions and refresh logs are retained as evidence.

### Phase 5 — AI, retrieval and governed agents

**Modules and tasks**
1. Provider abstraction so the application is not coupled to one hosted model vendor.
2. AI-assisted lead/account summaries grounded in CRM records and accompanied by source links.
3. Document ingestion: file validation, text extraction, chunking, metadata, tenant ACLs and deletion propagation.
4. Embeddings and pgvector retrieval with organization filters and access checks applied before context reaches a model.
5. Retrieval evaluation set: expected sources, relevance labels, answerability and citation checks.
6. AI actions with explicit tool allowlists, schema validation, user identity, organization context and least privilege.
7. Human approval for external messages, record mutations, bulk changes and financial/contractual actions.
8. Prompt/model versioning, cost/latency/error telemetry, redaction, retention policy and fallback behavior.
9. Local Ollama/model experiments for development; hosted models behind the provider interface where approved.
10. Lead scoring, churn signals and forecast assistance only after baseline metrics and evaluation datasets exist.

**Acceptance evidence**
- Every generated summary links to authorized source records; unsupported claims are identified as unknown.
- Cross-tenant documents and embeddings are never returned in retrieval tests.
- Prompt injection inside a customer document cannot bypass tool permissions or system policy.
- An agent cannot invoke a tool outside its allowlist or exceed the initiating user's permissions.
- Mutating and external actions pause for explicit approval and record approver, input, output and outcome.
- AI provider outage, timeout or malformed response falls back without disabling core CRM workflows.
- A benchmark reports answer quality, citation correctness, retrieval recall, latency and cost.

### Phase 6 — Mobile and field operations

**Primary choice:** React Native with TypeScript, because it reuses the project's existing language and API contracts. Do not build a second full mobile app in Flutter at the same time.

**Modules and tasks**
- Mobile sign-in and secure credential storage.
- Customer/contact lookup, assigned opportunities, task list and activity capture.
- Push notifications through Firebase Cloud Messaging where appropriate.
- Deep links into customer, case and opportunity records.
- Offline read cache and a deliberately narrow offline write queue.
- Sync conflict handling, retry visibility and user confirmation for conflicting edits.
- Device permission prompts and privacy-aware telemetry.
- Android/Kotlin exploration as a separate lab only when a feature requires it.

**Acceptance evidence**
- Tokens are stored using platform-secure storage, not plain preferences.
- Offline changes show pending/synced/failed state and never silently overwrite newer server values.
- Revoked sessions and tenant membership changes invalidate mobile access.
- Shared API contract tests remain consistent; mobile UI flows run on a defined Android emulator/device matrix.
- Push notifications contain no sensitive customer data in their visible payload.

### Phase 7 — Quality, security, cloud and reliability engineering

**Quality engineering**
- Unit tests for domain logic; API integration tests against real PostgreSQL; contract tests for service boundaries; Playwright end-to-end tests.
- Load/performance testing with k6 for critical read/write and queue paths.
- Security testing for authentication, authorization, injection, CSRF/CORS, rate limits, upload handling, dependency risks and secrets.
- Accessibility checks, keyboard navigation and responsive layout testing.
- Postman/Newman for API collections; Appium or device-cloud testing only for mobile flows that need it.
- Deterministic tests with isolated clocks, external services and generated data.

**DevOps and operations**
- GitHub branch rules, pull-request review, CODEOWNERS and migration review.
- GitHub Actions for lint/typecheck/test/build/security scan and artifact publishing.
- Docker images with non-root users, minimal runtime layers, health checks and pinned dependencies.
- AWS as the primary cloud-learning path: deploy web/API/workers, private PostgreSQL, Redis, object storage, secrets and TLS. Use Terraform for repeatable infrastructure.
- Learn Azure/GCP through deployment comparisons, not three simultaneous production environments.
- OpenTelemetry traces, structured logs, Prometheus metrics and Grafana dashboards.
- Staged rollout, feature flags, rollback, database migration compatibility and release tagging.
- Kubernetes is an advanced lab after Docker deployment and service reliability are understood; it is not a prerequisite for shipping.
- Backup retention, restore objectives, disaster-recovery procedures and an actual restore rehearsal.

**Acceptance evidence**
- A pull request cannot merge while required checks fail.
- A staging deployment can be rolled back using a documented procedure.
- Backup restore is demonstrated against a clean environment and the recovery result is checked.
- A trace follows one request from browser/API through a queue worker and integration adapter.
- Load tests report throughput, latency percentiles, error rate and resource limits with a reproducible workload.
- An incident drill produces a timeline, root-cause analysis, corrective action and regression test.

### Phase 8 — Enterprise integration and ecosystem labs

Build adapters, not clones. Select connectors according to a real workflow and available credentials.

**Prioritized integration sequence**
1. Email/calendar provider and inbound lead forms.
2. One e-commerce connector such as Shopify or WooCommerce for customer/order events.
3. One CMS/content source such as WordPress for lead capture and content metadata.
4. One accounting/ERP hand-off using a sandbox or documented mock adapter.
5. One identity/document collaboration integration such as Microsoft Entra ID/SharePoint or Google Workspace.
6. One enterprise CRM/ITSM adapter such as Salesforce, Dynamics 365 or ServiceNow as an interoperability exercise.
7. GIS/RPA/HRMS connectors only when a defined scenario needs them.

For every adapter, document OAuth/API key handling, scopes, webhooks, rate limits, pagination, retries, reconciliation, idempotency, deletion behavior and data ownership. Do not claim a live integration when only a mock or Postman collection exists.

**Acceptance evidence**
- External event → adapter → validated domain command → audit event is traceable.
- Synchronization is idempotent and supports reconciliation after missed events.
- Credentials are scoped, encrypted and never included in logs.
- Provider throttling and downtime are handled without data loss.
- Each connector has sandbox evidence or is clearly marked as a mock integration.

## 4. Skills coverage and where each skill belongs

| Skill family | Skills to demonstrate | ClientSphere application | Scope |
|---|---|---|---|
| Front end | HTML5, CSS, responsive UI, JavaScript, TypeScript, React, Next.js, Tailwind, forms, state, accessibility, performance | CRM, pipeline board, customer workspace, dashboards | Core |
| UI engineering | TanStack Query, Zustand, React Hook Form, Zod, Storybook, design systems | Server/client state separation, reusable tested components | Add as needed |
| Backend | Node.js, Express, REST, Python, FastAPI, Pydantic, auth, RBAC/ABAC, validation, OpenAPI | CRM APIs, analytics, service desk and adapters | Core |
| Distributed systems | Redis, BullMQ, webhooks, outbox, idempotency, retries, rate limiting, caching, circuit breaking | Workflows, imports, notifications and integrations | Core after CRM |
| Databases | SQL, PostgreSQL, schema design, transactions, indexes, isolation, migrations, query plans, backup/restore | Multi-tenant system of record | Core |
| Data storage | Object storage, signed URLs, retention, document metadata; pgvector for retrieval | Files, exports and AI knowledge base | Core/conditional |
| Data engineering | Python, Pandas, validation, ETL/ELT, reconciliation, lineage | Imports and analytical datasets | Core |
| BI | KPI modeling, Power BI, dashboard design; Tableau/Qlik comparison | Sales, support and operations analytics | Core (one BI tool first) |
| AI/ML | Model APIs, embeddings, RAG, evaluation, pgvector, Hugging Face/PyTorch fundamentals, Ollama, agent tools | Grounded summaries, search, prediction and approved actions | Advanced |
| Quality | Jest/Vitest, Supertest, Playwright, Postman/Newman, k6, security and accessibility testing | Regression, API contracts and production confidence | Core |
| Mobile | React Native, TypeScript, secure storage, push, deep links, offline sync; Android/Kotlin fundamentals | Field-sales and service companion | Advanced |
| DevOps/cloud | Git/GitHub, Linux, Docker, Compose, Actions, AWS, Terraform, secrets, TLS, rollback, observability | Delivery pipeline and hosted platform | Core |
| Reliability | OpenTelemetry, Prometheus, Grafana, incident response, SLI/SLO, RCA, backup/DR | Production operations evidence | Advanced |
| CMS/e-commerce | WordPress, WooCommerce, Shopify, SEO basics, webhooks and commerce APIs | Lead capture and customer/order synchronization | Integration labs |
| Enterprise platforms | Salesforce, Dynamics 365, ServiceNow, SharePoint, ERP/HRMS, RPA, GIS | Connector interoperability and workflow hand-offs | Selective labs |
| IT fundamentals | Linux shell, DNS, HTTP/TLS, ports, reverse proxies, networking, logs and troubleshooting | Deploy, debug and secure real services | Supporting skill |

### 4.1 Skills deliberately kept outside the core

These can be studied separately for a job description, but should not become new production stacks inside ClientSphere without a concrete requirement:

- Angular, Vue and AngularJS: separate front-end comparison exercises.
- PHP/Laravel, Java/Spring Boot, C#/.NET and Go: independent backend/service labs.
- Flutter/Dart: do not duplicate the React Native mobile roadmap.
- MongoDB: schema/modeling comparison; PostgreSQL remains the CRM system of record.
- Magento, multiple CMS products and several e-commerce platforms: connector labs, one at a time.
- MATLAB, Biopython, CAD/PLM, Unity, Tkinter/Kivy and unrelated specialist tools: separate domain projects, not CRM dependencies.
- Multiple BI, cloud, automation and testing vendors: learn the concepts deeply, then compare tools in small labs.

**Selection rule:** a technology enters the product when it solves a defined user problem, satisfies a dependency, and can be tested and operated. Otherwise it belongs in a focused lab.

## 5. Job-role evidence map

| Target role | Strongest ClientSphere evidence | Interview topics |
|---|---|---|
| Junior Full-stack Developer | Next.js/React flows, TypeScript, Express APIs, PostgreSQL, validation, end-to-end tests | Component design, server/client state, HTTP, API contracts, transactions, debugging |
| Backend Developer | Tenant-aware API, schema constraints, sessions, RBAC, outbox, queue workers, idempotency | SQL, indexing, isolation, authorization, concurrency, REST, retries and failure handling |
| QA Automation Engineer | Playwright journeys, Supertest integration tests, API collection, negative/security tests, k6 report | Test pyramid, fixtures, flaky tests, coverage vs confidence, boundary and regression tests |
| DevOps / Cloud Engineer | Docker images, CI/CD, AWS deployment, Terraform, secrets, observability, rollback and restore runbook | Linux, networking, containers, pipeline design, deployment strategies, monitoring and incidents |
| Data / BI Analyst | Python ingestion, documented KPI formulas, reconciled dashboards and data-quality report | SQL, joins, aggregation, data cleaning, metric grain, ETL and visualization choices |
| AI / Applied AI Engineer | Tenant-aware RAG, retrieval evaluation, citations, tool allowlists, approval flow and cost/latency telemetry | Embeddings, retrieval, chunking, evaluation, prompt injection, tool security and fallback |
| Integration Engineer | Signed webhooks, adapter contract, external ID mapping, reconciliation and replay | OAuth, API limits, webhook security, idempotency, retries and data mapping |
| Mobile Developer | React Native field workflow, secure storage, offline queue and push/deep links | Mobile lifecycle, network failures, secure persistence, synchronization and API contracts |

A resume claim should map to a demonstrable artifact: code path, test, CI run, dashboard, deployed URL, architecture decision, runbook or incident report. A planned skill is not evidence of experience.

## 6. Dependency map

~~~text
Tenant-safe CRM foundation
        |
        v
Pipelines + opportunities + activities
        |
        +--------------------------+
        |                          |
        v                          v
Customer 360 + service       Core workflow/event engine
operations                   (starts from CRM events)
        |                          |
        +-------------+------------+
                      |
                      v
             Integrations + approvals
                      |
                      v
          Import/data quality + analytics
                      |
                      v
             Governed AI / retrieval
                      |
                      v
          Mobile field companion
          (stable APIs + conflict rules)

Cross-cutting throughout: tenant security, automated tests,
CI/CD, observability, backups, rollback and incident drills.
~~~

AI retrieval depends on stable tenant permissions, document lifecycle and audit controls. Mobile offline writes depend on stable API contracts and conflict semantics. Production deployment depends on health checks, secrets, migration discipline, backups and rollback.

## 7. Definition of done for every module

A module is not complete because its page renders or one happy-path API returns 200.

Mark a module **Verified** only when it has:

1. A written user problem, boundary and data owner.
2. A schema/API contract and migration where needed.
3. Server-side authorization and tenant-isolation tests.
4. Success, validation, permission-denied and failure-path tests.
5. An accessible UI or documented API consumer where relevant.
6. Structured logs, audit events and operational visibility appropriate to its risk.
7. Updated architecture/development documentation.
8. CI evidence and a reproducible demonstration.
9. Explicit limits and known risks recorded.

Use these statuses consistently:
- **Pending:** not implemented.
- **In progress:** active implementation; some paths may exist.
- **Implemented — unverified:** code exists but acceptance evidence is missing.
- **Verified:** acceptance tests and supporting evidence pass.
- **Deferred:** intentionally excluded with a reason.

## 8. Priority order and immediate backlog

Do not start by implementing AI, mobile and three external platforms simultaneously. The highest-return order is:

1. Finish pipeline/stage/opportunity APIs and opportunity team permissions.
2. Build the Kanban and opportunity detail workflow.
3. Add activity timeline and tasks.
4. Add import preview/commit and sales dashboards.
5. Expand tenant, concurrency and transition tests.
6. Build Customer 360 and the support-case lifecycle.
7. Add an outbox-backed workflow worker and one sandbox integration.
8. Establish KPI definitions, Python ingestion and one Power BI dashboard.
9. Add evaluated, tenant-aware RAG and approval-gated AI actions.
10. Add the React Native companion, then production cloud/reliability evidence and selected enterprise adapters.

### Immediate next implementation slice: pipeline and stage API integrity

- Read the existing pipeline/stage/opportunity migrations and route structure before changing schema.
- Implement organization-scoped pipeline and stage read/create/update operations using current API conventions.
- Enforce stage-to-pipeline ownership at validation and database boundaries where feasible.
- Add negative tests for cross-tenant pipeline IDs, a stage from the wrong pipeline, inactive stages and unauthorized roles.
- Keep opportunity mutation work after the pipeline/stage contract is stable.

**Acceptance test:** an authenticated user can list and manage only their organization's pipelines and stages; API tests reject cross-tenant pipeline/stage reads and writes; and a database-level constraint rejects a stage-to-pipeline relationship when the stage does not belong to that pipeline and organization, even when the API is bypassed. Opportunity-stage assignment through opportunity mutations is verified in the next slice.

## 9. Portfolio presentation package

Maintain this evidence bundle as phases are completed:

- [architecture.md](architecture.md): current architecture and data ownership.
- [roadmap.md](roadmap.md): live implementation status and immediate next work.
- [assessment-matrix.md](assessment-matrix.md): 15-assessment traceability and evidence.
- **master-engineering-roadmap.md:** long-range scope, dependencies and job mapping.
- docs/adr/: material architecture decisions and trade-offs.
- docs/runbooks/: deploy, rollback, backup/restore, queue recovery and incident response.
- docs/testing/: test strategy, load profile, security checks and test data.
- docs/integrations/: adapter contracts and provider setup.
- docs/ai/: evaluation dataset, retrieval metrics, prompt/model versions and safety test results.

For each substantial feature, retain a short demo, test output or CI link and an explanation of the engineering trade-off. This turns the repository into evidence that can support interviews, not just a long technology list.

---

**Roadmap rule:** ClientSphere becomes exceptional through depth, traceability, reliability and a coherent business workflow—not by maximizing the number of frameworks in its package file.
