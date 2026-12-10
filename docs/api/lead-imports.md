# Lead CSV import API

All routes require an authenticated session. The server derives the organization from the session. CRM administrators, sales managers, sales representatives and marketing members can create and review imports in their active organization.

## Endpoints

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/lead-imports` | List recent imports for the current organization |
| POST | `/api/v1/lead-imports/preview` | Parse, map, validate and persist a preview |
| GET | `/api/v1/lead-imports/:importId` | Read a preview and paginated rows |
| POST | `/api/v1/lead-imports/:importId/commit` | Import valid rows exactly once |

## Preview request

```json
{
  "fileName": "prospects.csv",
  "idempotencyKey": "00000000-0000-4000-8000-000000000001",
  "mapping": {
    "firstName": 0,
    "lastName": 1,
    "email": 2,
    "companyName": 3
  },
  "csvText": "First Name,Last Name,Email,Company Name\nAsha,Sharma,asha@example.test,Northwind"
}
```

The column indexes are zero-based. `firstName` and `lastName` are required. `email`, `companyName`, `jobTitle` and `source` are optional. One CSV column cannot be mapped to multiple lead fields.

Limits are 512 KiB, 5,000 non-empty data rows and 50 columns. Quoted commas, escaped double quotes and embedded newlines are supported. A header row and at least one non-empty data row are required.

The response includes a job ID and counts for total, valid, invalid and duplicate rows. `GET /:importId?page=1&pageSize=50` returns staged row data, validation messages and duplicate candidates. A page size above 100 is capped.

## Validation and duplicate policy

- First name and last name are required (maximum 100 characters each).
- Email is optional; when supplied it must be valid and at most 255 characters.
- Company name and job title are limited to 200 and 120 characters; source is limited to 80.
- Email comparisons use lowercase normalized email within the authenticated organization.
- Exact matches to existing leads and earlier valid rows in the same CSV are flagged as duplicates and are skipped.
- A duplicate is never merged into or used to overwrite an existing lead. Review the candidate and correct/re-upload the source file when needed.
- Validation failures and duplicates do not block valid rows from being committed.

Only mapped values, validation messages and candidate metadata are staged. The original CSV text and unmapped columns are not persisted.

## Commit and idempotency

`POST /api/v1/lead-imports/:importId/commit` does not need a separate body. It locks the organization-scoped import job, inserts only rows still marked `valid`, marks successfully inserted rows as `imported`, updates the job and writes audit events in one transaction.

The unique organization/email constraint is checked again at commit. If another request created the same email after preview, that row is skipped as a concurrent duplicate. The job records the final result and `committed_at`. Repeating the commit returns that stored result with `alreadyCommitted: true` and never inserts the leads again.

Preview retries are protected by `idempotencyKey`. Repeating the same key with the same CSV hash and column mapping returns the existing job. Reusing the key for different content or mapping returns HTTP 409 `IMPORT_IDEMPOTENCY_KEY_REUSED`.

## Errors

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid mapping, malformed CSV, headers or row structure |
| 401 | `UNAUTHENTICATED` | No active session |
| 403 | `FORBIDDEN` | Role is not allowed to import leads |
| 404 | `IMPORT_NOT_FOUND` | Job is absent or outside the caller's organization |
| 409 | `IMPORT_IDEMPOTENCY_KEY_REUSED` | Key already identifies different preview content |
| 413 | `CSV_TOO_LARGE` | CSV exceeds 512 KiB |

There is no merge or delete operation for staged import rows. Jobs and imported rows remain associated with the organization and creator for auditability.
