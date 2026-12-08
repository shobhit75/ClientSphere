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
