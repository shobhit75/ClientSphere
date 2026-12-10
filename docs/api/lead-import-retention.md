# Lead import history and retention

All routes are under **/api/v1/lead-imports** and require an authenticated organization session.

## History

- **GET /** returns the caller's paginated import history. CRM admins and sales managers see organization imports; other permitted roles see imports they created.
- **GET /:importId** returns the job summary and paginated rows while row-level data remains inside the retention window.
- Once the retention window expires, the detail endpoint returns the job summary with an empty row list and retentionExpired set to true. A preview that has expired cannot be committed.
- Committed jobs remain idempotently readable as summaries after row-data cleanup.

## Retention policy (CRM admins and sales managers)

**GET /retention** returns the policy and counts of expired jobs and row payloads awaiting cleanup.

**PUT /retention** accepts a JSON body with retentionDays, for example:

~~~json
{ "retentionDays": 90 }
~~~

The accepted range is 30–365 days. The default is 90 days. A policy change applies to existing and future import jobs in the organization.

## Explicit cleanup

**POST /retention/purge** requires a JSON body with explicit confirmation:

~~~json
{ "confirm": true }
~~~

It deletes only lead_import_rows for expired jobs, then stamps lead_import_jobs.rows_purged_at. It preserves import job summaries, the committed result, audit events and leads already created by the import. The operation is transactional and tenant-scoped. It does not run automatically; a manager must trigger it, or an external scheduler may call the endpoint using an appropriately authorized service/session.

Retention changes and cleanup actions are written to the organization audit log. A 403 response indicates the caller is not a CRM admin or sales manager; a 400 response indicates invalid settings or missing explicit purge confirmation.
