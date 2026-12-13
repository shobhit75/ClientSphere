# Mail automation

Schedule one-off or recurring email from a user's own Gmail account. Adapted from the standalone Gmail reminder app, rebuilt on ClientSphere's Express/PostgreSQL stack with organization scoping, roles and audit events.

## How it works

- **Sender**: each user connects a Gmail address and a Google app password (`PUT /api/v1/mail-automation/account`). The credentials are verified against Gmail, then the password is stored AES-256-GCM encrypted (`mail_accounts`). It is never returned by the API.
- **Schedules**: `mail_schedules` holds subject, plain-text body, up to 50 recipients, a first send time, and a recurrence (`none`, `daily`, `weekly`, `monthly`, `yearly`) with an optional end time. Bodies are plain text; the HTML part is generated with escaping.
- **Scheduler**: an in-process timer (default every 30 s) claims due rows with `FOR UPDATE SKIP LOCKED`, so multiple API replicas never process the same row concurrently. After a successful send, recurring schedules advance to the next occurrence *after now*, counted from the original anchor (a monthly mail on the 31st does not drift to the 28th, and downtime does not cause a burst of catch-up mails). One-off schedules become `completed`.
- **Retries**: failures back off 2, 4, 8 ... minutes (max 60) and the schedule becomes `failed` after `MAIL_MAX_ATTEMPTS`. A user can re-queue or cancel it. Every attempt is stored in `mail_send_log`.
- **Delivery guarantee**: at-least-once. If a worker crashes after Gmail accepts a message but before the status update, the row is re-claimed after 10 minutes and may be sent again.
- **Cron trigger**: `POST /api/v1/mail-automation/run-due` with header `x-cron-token: $MAIL_CRON_TOKEN` runs one tick. Use it from a cloud scheduler with `MAIL_SCHEDULER_ENABLED=false` for serverless or scale-to-zero deployments.

## Endpoints (all under `/api/v1/mail-automation`, session required except `run-due`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET / PUT / DELETE | `/account` | Connection status, connect/replace, disconnect |
| GET / POST | `/schedules` | List (own; admins and managers see the organization), create |
| GET | `/schedules/:id/log` | Delivery attempts |
| POST | `/schedules/:id/retry` | Queue a failed or pending schedule for the next tick |
| DELETE | `/schedules/:id` | Cancel |
| POST | `/run-due` | Cron-token protected scheduler tick |

Create/connect require `crm_admin`, `sales_manager`, `sales_rep` or `marketing`. Support users can only view their own schedules.

## Configuration and secrets

| Variable | Purpose |
| --- | --- |
| `MAIL_ENCRYPTION_KEY` | 32-byte key (64 hex chars or base64). Without it the feature reports "not configured". Rotating it invalidates stored app passwords; users reconnect. |
| `MAIL_CRON_TOKEN` | 32+ character token for `run-due`. Endpoint is disabled when unset. |
| `MAIL_SCHEDULER_ENABLED` | `true` (default outside tests) or `false` |
| `MAIL_SCHEDULER_INTERVAL_SECONDS` | Tick interval, default 30 |
| `MAIL_MAX_ATTEMPTS` | Attempts before `failed`, default 5 |

No secret values live in this repository. Provision `MAIL_ENCRYPTION_KEY` and `MAIL_CRON_TOKEN` in the private secrets repository / secret manager and have the deployment retrieve them at runtime into the API container environment.
