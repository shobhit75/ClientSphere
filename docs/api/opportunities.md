# Opportunity API

All routes are mounted under `/api/v1/opportunities` and require an authenticated session. The API derives the organization from the current session; clients must not send an organization ID to select a tenant.

## Routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/` | Paginated opportunity list |
| POST | `/` | Create an opportunity |
| GET | `/:opportunityId` | Read an opportunity and its team |
| PATCH | `/:opportunityId` | Update fields or move stages |
| GET | `/:opportunityId/team` | List team members |
| POST | `/:opportunityId/team` | Add a team member or change their role |
| DELETE | `/:opportunityId/team/:userId` | Remove a team member |

There is intentionally no hard-delete route. Closing an opportunity is represented by a closed-won or closed-lost stage; retention and archive behavior should be designed separately so audit and activity history are not accidentally cascaded away.

## Create

Example request:

```json
{
  "name": "Northwind annual renewal",
  "amount": 12500.5,
  "currency": "INR",
  "pipelineId": "00000000-0000-4000-8000-000000000001",
  "stageId": "00000000-0000-4000-8000-000000000002",
  "companyId": null,
  "expectedCloseDate": "2027-03-31"
}
```

- `name` is required, 1–200 characters.
- `amount` defaults to 0, must be non-negative and supports at most two decimal places.
- `currency` defaults to `USD` and must be a three-letter code; it is normalized to uppercase.
- `pipelineId` and `stageId` are required and must identify an active pipeline and an active, open stage belonging to that pipeline in the current organization.
- `companyId` is optional and nullable; a supplied company must belong to the current organization.
- `ownerUserId` is optional. By default the creator is the owner. Only CRM admins and sales managers may assign another active organization member.
- `expectedCloseDate` is optional, nullable and date-only (`YYYY-MM-DD`).

A successful creation returns HTTP 201 and `version: 1`.

## List and read

The list supports `page`, `pageSize` (maximum 100), `search`, `pipelineId`, `stageId` and `ownerUserId`. The owner filter is manager/admin-only.

CRM admins and sales managers can see all opportunities in their organization. Sales representatives can see opportunities they own or that have a team membership assigned to them. A representative cannot enumerate other owners by changing query parameters. A record outside the caller's organization or visibility scope returns 404.

## Update and optimistic concurrency

Every PATCH request must include `expectedVersion` from the latest response:

```json
{
  "expectedVersion": 1,
  "amount": 16000,
  "currency": "INR",
  "stageId": "00000000-0000-4000-8000-000000000003"
}
```

Only supplied business fields are changed. On success the response includes the incremented `version`. A stale version returns HTTP 409 with `OPPORTUNITY_VERSION_CONFLICT`; clients should reload the record and reconcile rather than silently retrying the stale payload.

Successful team additions, role changes and removals also increment the opportunity version. This makes a change to who can see or edit a record invalidate older client versions.

Stage rules:
- The target stage must be active and belong to the selected pipeline in the current organization.
- Moving across pipelines is manager/admin-only.
- A representative may move an open opportunity to an active stage, including a closed-won or closed-lost stage.
- A closed opportunity cannot move directly from one closed outcome to the other.
- Reopening a closed opportunity into an open stage is manager/admin-only. After reopening, it can be closed with a different outcome.

## Team membership

Request:

```json
{
  "userId": "00000000-0000-4000-8000-000000000004",
  "role": "editor"
}
```

Supported roles:
- `collaborator`: can read the opportunity and team, but cannot edit opportunity fields.
- `editor`: can read and edit opportunity fields, but cannot manage team membership.

The database also constrains stored team roles to `collaborator` or `editor`; unsupported role values are rejected even when SQL bypasses the API.

Only the opportunity owner, a CRM admin or a sales manager can add, change or remove team members. Team users must be active members of the same organization. The owner is not separately listed as a team member.

## Authorization summary

| Action | CRM admin / sales manager | Sales rep owner | Sales rep editor | Sales rep collaborator |
|---|---:|---:|---:|---:|
| List all organization opportunities | Yes | No | No | No |
| Read owned/assigned opportunity | Yes | Yes | Yes | Yes |
| Create opportunity | Yes | Yes (self-owned) | Yes (self-owned) | Yes (self-owned) |
| Edit opportunity fields | Yes | Yes | Yes | No |
| Reassign owner / change pipeline | Yes | No | No | No |
| Manage team membership | Yes | Yes | No | No |
| Reopen a closed opportunity | Yes | No | No | No |

## Error contract

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid payload, ID or date |
| 401 | `UNAUTHENTICATED` | No valid active session |
| 403 | `FORBIDDEN` or specific permission code | Caller lacks the required role or assignment |
| 404 | `OPPORTUNITY_NOT_FOUND`, `PIPELINE_NOT_FOUND`, `STAGE_NOT_FOUND`, etc. | Record is absent or outside the caller's tenant |
| 409 | `OPPORTUNITY_VERSION_CONFLICT` | Client version is stale |
| 409 | `PIPELINE_OR_STAGE_INACTIVE` | Target pipeline or stage is inactive |
| 409 | `CLOSED_OPPORTUNITY_REOPEN_REQUIRED` | A closed outcome cannot be switched directly |
| 422 | `STAGE_PIPELINE_MISMATCH` | Stage exists in the organization but belongs to another pipeline |

All create, field update, stage transition and team membership mutations write an audit event in the same database transaction as the business change.


## Web workflow

The web client exposes an opportunity board at `/opportunities` and a detail route at `/opportunities/:opportunityId`.

- The board loads active pipelines, stages and tenant-visible opportunities. It supports pagination in batches of 100, drag-and-drop between stages, and an accessible stage selector on every card.
- Stage changes include the record's current `version` as `expectedVersion`. The web API client preserves the HTTP status and server error code. On `OPPORTUNITY_VERSION_CONFLICT`, the board reloads rather than automatically replaying the stale stage change.
- The detail page loads the record and its pipeline stages, supports edits to name, amount, currency, expected close date and stage, and sends only changed fields with `expectedVersion`. A conflict reloads the latest record and asks the user to review it before saving again.
- The detail page displays team roles and allows the owner or a manager/admin to remove team members. Adding members through a searchable picker is pending a tenant-scoped active-member directory API; the existing backend team-add endpoint remains available to authorized API clients.
- The audit log is not a substitute for a user-facing activity timeline. Calls, emails, meetings and tasks are not yet displayed as activities in this screen.
