# Development guide

## Prerequisites

- Docker Desktop with Docker Compose v2
- Node.js 22 or newer
- Python 3.12 for FastAPI
- Git

## Environment

Copy .env.example to .env. Set a unique JWT_SECRET with at least 32 characters and a strong administrator password of at least 14 characters. Never commit .env.

The example secrets are local-development placeholders. Replace the PostgreSQL password, JWT secret, administrator password and intelligence service token before use. Use a URL-safe PostgreSQL password because the local DATABASE_URL embeds it. Compose binds the published ports to 127.0.0.1; use a reverse proxy and private service networking for hosted environments.

## Start infrastructure and migrate

~~~bash
docker compose up -d postgres redis
npm install
npm run db:migrate
npm run db:seed
~~~

The seed command provisions an administrator from bootstrap environment variables. It does not insert a shared demo password or public demo user.

## Run services

~~~bash
npm run dev
~~~

- Web UI: http://localhost:3000
- Express API: http://localhost:4000
- API liveness: http://localhost:4000/health/live
- API readiness: http://localhost:4000/health/ready

Run FastAPI separately:

~~~bash
cd services/intelligence
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
~~~

## Full Compose

~~~bash
docker compose up --build
~~~

The API container applies migrations, provisions the first administrator using the bootstrap values in .env, and then starts. Subsequent starts reuse the same organization and account. The web and API are exposed on localhost ports 3000 and 4000; FastAPI on 8000.

## Tests and builds

~~~bash
npm test -w @clientsphere/api
npm run build -w @clientsphere/api
npm run typecheck -w @clientsphere/web
npm run build -w @clientsphere/web
cd services/intelligence && pytest -q
~~~

API integration tests require a migrated PostgreSQL database and use DATABASE_URL.


## Browser end-to-end tests (Playwright)

The browser suite runs against the production API and Next.js servers, not mocked routes. It uses an isolated organization and disposable users created directly in the test database, then deletes that organization during test cleanup.

Prerequisites:
- A migrated PostgreSQL database available through `DATABASE_URL`.
- A valid test `JWT_SECRET` with at least 32 characters.
- JavaScript dependencies installed with `npm ci`.

Run the full local browser suite after building both applications:

~~~bash
npm run db:migrate
npm run build -w @clientsphere/api
npm run build -w @clientsphere/web
npx playwright install chromium
npm run e2e
~~~

`playwright.config.ts` starts `apps/api` and `apps/web` using their production start commands and waits for API readiness and the web route before executing tests. The browser suite currently covers:
- Opening a tenant-visible opportunity from the Kanban board.
- Two users editing one opportunity: a stage change wins, a stale field update is rejected, and the stale page reloads without overwriting the saved amount.
- Two users completing the same task: the stale activity version is rejected and the latest completed state reloads.
- Searching active organization members and adding one as an opportunity editor.
- Opening lead and contact profile routes, creating a type-specific activity on each, and checking the stored lead/contact associations.
- Closing an opportunity as won, verifying representative reopen is rejected, reopening as a manager, and closing it as lost while checking the database version.
- Loading the sales report as a manager and representative, confirming role-appropriate scope and changing the reporting window.

CI installs Chromium and runs `npm run e2e` after the API and web production builds. On local failures, Playwright retains screenshots and traces under `test-results/`.


## CSV lead imports

Sign in to ClientSphere and open `/imports/leads` (also linked from the CRM workspace). Choose a CSV file, confirm the suggested first-name/last-name and optional email/company/job-title/source column mappings, then preview the import before committing.

The API accepts a maximum of 512 KiB, 5,000 data rows and 50 columns. CSV parsing supports quoted commas, doubled quotes and embedded line breaks. The preview stores only mapped lead fields, validation errors and duplicate candidates; the uploaded CSV text itself is not persisted. Exact normalized-email duplicates already in the organization or earlier in the same file are shown and skipped. Records are never silently merged.

Only valid, non-duplicate rows are inserted. The commit runs in one database transaction, writes a lead audit event per inserted lead and an import-job audit event, and uses a locked job state so repeating the commit returns the original result without creating leads twice. The preview endpoint also uses a client idempotency key to make retried requests safe.


## Import history and retention

Open /imports/history from the CSV import page to review previous imports. The API keeps a tenant-scoped summary for every job. CRM admins and sales managers can set row-payload retention from 30 to 365 days (default 90) and preview the number of expired imports and rows awaiting cleanup.

Cleanup is explicit: a manager selects **Purge expired row data**. The operation removes stored mapped row values, validation messages and duplicate candidates for expired imports, but preserves the import summary, committed result, audit events and leads already created. Expired preview-only imports can no longer be committed. Cleanup is manager-triggered rather than automatic; an external scheduler can call the protected purge endpoint if scheduled retention enforcement is required.


## Sales reports

Open `/reports/sales` from the CRM workspace. The dashboard displays open pipeline value by currency, probability-weighted pipeline by currency, opportunity stage distribution, closed-deal win rate, the current status mix of leads created in the selected window, and task completion among tasks created in that window.

The API endpoint is `GET /api/v1/reports/sales?range=30d`; supported windows are `7d`, `30d`, `90d` and `365d`. Managers and CRM admins see the organization. Sales representatives see opportunities they own or are shared on, their own leads, and tasks assigned to them. All totals are tenant-scoped.

Metric definitions matter: win rate is an all-time snapshot of currently closed deals; lead status is the current state of a lead cohort created during the selected window; task completion is the current state of tasks created during that window. Stage distribution is not presented as historical stage conversion. Monetary values remain separated by currency. Migration 0010 adds composite tenant/time indexes for manager and owner lead cohorts plus tenant/time indexes for task reporting; weighted forecast amounts are rounded to two decimal places in the API.

API tests cover tenant and role visibility, mixed currencies, pipeline outcomes, lead/task cohorts and invalid windows. The Playwright suite also checks manager and representative report access. Exact-head CI evidence: [run 48600952967](https://github.com/shobhit75/ClientSphere/actions/runs/48600952967) reports 37/37 API tests, 8/8 Playwright tests, 3 Python tests, migrations, API/web builds, web typecheck and npm audit (0 vulnerabilities) successful at the individual-step level. GitHub still returned the aggregate workflow/check status as `in_progress` at the time this evidence was recorded.


## Explainable lead scoring

Open a lead profile at `/leads/:leadId`. An authorized lead owner, sales manager or CRM admin can select **Calculate lead score**. The profile shows the saved numeric score, priority band, actionability, scoring version and all seven factor contributions with human-readable reasons.

The Express route `POST /api/v1/leads/:leadId/score` requires an empty body. The API derives the lead signals from the authenticated tenant's database records and verifies the caller may score the lead. It forwards no name or raw email to Python. Scoring runs in the internal FastAPI service at `POST /v1/leads/score` with the shared internal service token. Docker Compose uses the service DNS name `http://intelligence:8000`; local development uses `http://localhost:8000`.

The `rules-v1` score is a deterministic 0–100 prioritization heuristic. It uses source (30 points), email availability (10), company (10), job title (5), CRM status (20), recent activity (15) and lead age (10). See [the scoring API contract](api/lead-scoring.md) for every band and exact mapping. Each factor exposes its own contribution and reason. Converted and unqualified leads are explicitly not actionable.

This is not a trained or calibrated predictive model. Do not use it as an automatic decision about a person. It has not been validated against historic outcomes or fairness criteria.

Python tests cover scoring determinism, rule explanations, banding, validation and internal-token access. API tests use a local scoring-service stub to verify tenant scope, owner permissions, non-PII feature payload, database score persistence and audit history. Playwright checks the explanation panel. Exact-head verification passed on [GitHub Actions run 48607029024](https://github.com/shobhit75/ClientSphere/actions/runs/48607029024): 38/38 API tests, 9/9 Python tests, 8/8 Playwright tests, API/web builds, web typecheck, database migrations, Docker Compose validation and npm audit (0 vulnerabilities).


## Workflow automation

Open /automations from the workspace. CRM admins and sales managers can create and enable/disable tenant-scoped rules. The first supported triggers are lead creation and lead status changes. Lead creation from the CSV import commit is also emitted as a trigger event.

Rules accept up to eight AND-combined conditions over lead status, source and company-presence. The allowlisted actions are:
- Create a task on the lead, assigned to its current owner.
- Change the lead's status.

A delay from zero to 86,400 seconds is stored with the execution rather than held in process memory. The API process runs a database-backed worker every two seconds. Multiple API replicas coordinate using PostgreSQL row locks and SKIP LOCKED; five-minute worker leases can be recovered after a process interruption.

Transient failures use exponential retry delays (15, 30, 60 and 120 seconds) and stop after five attempts. Execution history is available at GET /api/v1/automations/executions. Rule updates use optimistic versions. Generated status-change events carry the automation ancestry path: a rule already in the path is not re-enqueued, and the chain cannot exceed five levels.

See the automation API contract in docs/api/automations.md. This first slice does not send emails, call third-party APIs, run arbitrary code, or implement contact/opportunity/activity triggers.
