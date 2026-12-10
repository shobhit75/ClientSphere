# Workflow automation API

All routes are under /api/v1/automations and require an authenticated organization session with the crm_admin or sales_manager role. Every rule, event and execution is scoped to the active organization.

## List rules

GET / returns the organization's automation definitions.

## Create a rule

POST / accepts a rule definition:

~~~json
{
  "name": "Website lead follow-up",
  "triggerType": "lead.created",
  "conditions": [
    { "field": "source", "operator": "eq", "value": "website" },
    { "field": "hasCompany", "operator": "eq", "value": true }
  ],
  "action": {
    "type": "create_task",
    "subject": "Call the new website lead",
    "dueInHours": 24
  },
  "delaySeconds": 0,
  "isEnabled": true
}
~~~

Supported triggers:
- lead.created
- lead.status_changed

Supported condition fields and operators:
- status: eq, neq
- source: eq, neq, contains
- hasCompany: eq, neq

Conditions are combined using AND logic; up to eight conditions are accepted.

Supported actions:
- create_task: requires subject; optional body and dueInHours (0–720). The task is assigned to the lead's current owner.
- set_lead_status: requires one of new, contacted, qualified, unqualified or converted.

delaySeconds is an integer from 0 to 86,400. The default is zero. No arbitrary code, shell command, SQL, external URL, email recipient or model-supplied action is accepted.

## Update or disable a rule

PATCH /:automationId requires expectedVersion and one or more fields:

~~~json
{ "expectedVersion": 1, "isEnabled": false }
~~~

The version increments on a successful update. A stale version returns 409. Disabling a rule prevents new executions from being enqueued; already-queued work is marked skipped if it has not started by the time the worker claims it.

## Execution history

GET /executions?page=1&pageSize=25 returns organization-scoped execution records, including trigger type, status, attempt count, next run time, result and last error. An optional automationId filter is supported.

## Event and worker semantics

Lead-created events are emitted for ordinary lead creation and CSV import commits. Lead-status-changed events are emitted only when the persisted status actually changes. Event creation and execution scheduling happen in the same database transaction as the lead mutation.

The API process polls the PostgreSQL queue every two seconds. Multiple replicas coordinate with row locks and SKIP LOCKED; a stale five-minute lease can be reclaimed. Transient failures retry after 15, 30, 60 and 120 seconds, with a maximum of five attempts. The fifth failure becomes terminal.

Status-changing actions may create another lead-status-changed event. The event carries its automation ancestry: a rule already in the ancestry is not scheduled again, and the chain is capped at five levels. Loop prevention is written to the audit log.

This delivery does not implement external email/calendar/telephony actions, contacts/opportunities/activity triggers, nested boolean expressions, human approvals or a dedicated worker container.
