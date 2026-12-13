# ClientSphere

Enterprise CRM, Sales Pipeline & Workflow Automation Platform.

ClientSphere is an assessment project for Orion LMS Project 06. The implementation is organized around a typed Next.js interface, an Express REST API that owns CRM business data, a separately deployable FastAPI intelligence service, PostgreSQL as the system of record, and Redis for asynchronous jobs.

## Architecture

- `apps/web`: Next.js App Router, React, TypeScript and Tailwind CSS.
- `apps/api`: Express REST API, Zod validation, PostgreSQL access and server-side authorization.
- `services/intelligence`: FastAPI/Pydantic service for explainable sales intelligence.
- PostgreSQL: organizations, memberships, leads, contacts, companies, relationships, opportunities, activities and audit events.
- Redis: queue/cache infrastructure. The API owns business records; background jobs must be idempotent.
- Docker Compose: local development dependencies and application services.

Mail automation (scheduled and recurring Gmail sends) is documented in [docs/mail-automation.md](docs/mail-automation.md).

See [docs/architecture.md](docs/architecture.md), [docs/roadmap.md](docs/roadmap.md) and [docs/assessment-matrix.md](docs/assessment-matrix.md).

## Local setup

Requirements: Docker Desktop with Compose, Node.js 22+, and Python 3.12+ (for running the intelligence service outside Compose).

1. Copy `.env.example` to `.env` and replace development secrets.
2. Start infrastructure: `docker compose up -d postgres redis`.
3. Install JavaScript workspaces: `npm install`.
4. Apply the database schema: `npm run db:migrate`.
5. Provision the first administrator from the bootstrap variables in `.env`: `npm run db:seed`.
6. Start all JavaScript apps: `npm run dev`.
7. Start FastAPI separately: `cd services/intelligence && python -m venv .venv && .venv/Scripts/activate` (Windows) or `source .venv/bin/activate` (macOS/Linux), then `pip install -r requirements.txt && uvicorn app.main:app --reload --port 8000`.

The exact commands and environment contracts are documented in [docs/development.md](docs/development.md). For the complete container path, use `docker compose up --build`.

## Security model

- Every CRM record is scoped to an organization.
- A user's organization membership and role are resolved by the API; the client never supplies an authoritative role.
- Resource-level access checks run on the server.
- Secrets belong in environment variables or a secret manager, never in source control.
- AI suggestions are not system facts. AI workflows must use authorized data, cite source records, and require approval before consequential writes.

## Project status

The first foundation milestone is committed: organization-aware sign-in, lead management, a relational schema, a FastAPI analytics endpoint, Compose services and CI checks. Several assessment modules remain in progress or pending; see the roadmap and matrix. Check [docs/roadmap.md](docs/roadmap.md) for completed, in-progress and not-yet-verified work. A green CI run proves only the checks it actually executes; it does not prove third-party integrations or a production deployment.

## Assessment

The supplied Orion LMS handbook defines 15 mandatory assessments, each scored out of 100 points. See [docs/assessment-matrix.md](docs/assessment-matrix.md) for the traceability matrix.
