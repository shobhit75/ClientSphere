# Lead and contact activity API

All routes require an authenticated session. The organization is derived from the session; clients cannot choose a tenant by sending an organization ID.

## Timeline routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/leads/:leadId/activities` | Read a lead's paginated activity timeline |
| POST | `/api/v1/leads/:leadId/activities` | Add an activity to a lead |
| GET | `/api/v1/contacts/:contactId/activities` | Read a contact's paginated activity timeline |
| POST | `/api/v1/contacts/:contactId/activities` | Add an activity to a contact |
| PATCH | `/api/v1/activities/:activityId` | Update a lead/contact activity or complete/reopen its task |

The existing opportunity activity endpoint remains separate at `/api/v1/opportunities/activities/:activityId`, because opportunity updates must also enforce opportunity team visibility and editor/collaborator permissions.

## Read and filter

Example:

```http
GET /api/v1/leads/00000000-0000-4000-8000-000000000001/activities?page=1&pageSize=30&kind=task
```

- `page` defaults to 1.
- `pageSize` defaults to 30 and is capped at 100.
- `kind` is optional and accepts `task`, `call`, `email`, `meeting` or `note`.
- Results are ordered newest-first by `created_at`, then by activity ID for deterministic pagination.
- The response includes `data` and `meta: { page, pageSize, total }`.

Read access matches the current lead/contact profile APIs: any authenticated active member of the same organization can read a record and its timeline. A record from another organization returns 404, including when the caller is an administrator in their own organization.

## Create

Example request:

```json
{
  "kind": "task",
  "subject": "Send the revised proposal",
  "body": "Include the implementation timeline and annual pricing.",
  "dueAt": "2027-03-15T10:00:00.000Z"
}
```

Supported fields:
- `kind` is required and must be `task`, `call`, `email`, `meeting` or `note`.
- `subject` is required, trimmed and limited to 200 characters.
- `body` is optional, nullable and limited to 10,000 characters.
- `dueAt` is optional, nullable ISO-8601 datetime with an explicit offset.
- `ownerUserId` is optional. It defaults to the current user. Only CRM administrators and sales managers may assign another active member of the same organization.

Create permission follows the record's existing write policy: CRM administrators and sales managers can create activities for organization records; a sales representative can create activities on records they own. Other representatives cannot add activities to a peer's record. A foreign or inactive assignee is rejected without disclosing another organization's records.

The response returns the activity DTO with `owner`, `createdBy`, `createdAt`, `updatedAt` and `version`. Creation and its audit event are committed in the same transaction.

## Update and task completion

Example:

```http
PATCH /api/v1/activities/00000000-0000-4000-8000-000000000002
Content-Type: application/json
```

```json
{
  "expectedVersion": 1,
  "completed": true
}
```

Supported update fields are `subject`, `body`, `dueAt`, manager/admin-only `ownerUserId`, and task-only `completed`. Every update must include the current positive integer `expectedVersion`.

A CRM administrator or sales manager can update activities for the organization. A sales representative may update an activity on a record they own. An activity's owner or creator may also update that activity. Reassignment to another member is manager/admin-only and the target must be an active member of the same organization.

Only activities whose kind is `task` can be completed or reopened. A stale version returns HTTP 409 with `ACTIVITY_VERSION_CONFLICT`; the client must reload the current activity before retrying. Successful updates increment the version and emit an audit event in the same transaction.

## Error contract

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid UUID, kind, paging filter or payload |
| 401 | `UNAUTHENTICATED` | No valid active session |
| 403 | `FORBIDDEN`, `ACTIVITY_UPDATE_FORBIDDEN` | Caller lacks record/activity write permission |
| 403 | `ACTIVITY_OWNER_CHANGE_FORBIDDEN` | Only managers/admins may reassign activity ownership |
| 404 | `LEAD_NOT_FOUND`, `CONTACT_NOT_FOUND` | Parent is absent or outside the caller's tenant |
| 404 | `ACTIVITY_NOT_FOUND` | Activity is absent or outside the caller's tenant |
| 404 | `ACTIVITY_OWNER_NOT_FOUND` | Assignee is not an active member of the current organization |
| 409 | `ACTIVITY_VERSION_CONFLICT` | Activity changed after the client's version was read |
| 422 | `ACTIVITY_COMPLETION_NOT_SUPPORTED` | Only tasks may be completed/reopened |

There is no activity hard-delete endpoint. The existing relational model enforces exactly one parent association (lead, contact or opportunity) and same-organization foreign keys. Migration `0008_entity_activity_indexes.sql` adds tenant/parent/date indexes for lead and contact timelines, including filtered kind indexes.

## Web workflow

The lead profile route is `/leads/:leadId`; the contact profile route is `/contacts/:contactId`. Both use the shared activity timeline component. The timeline supports adding all five activity kinds, filtering by kind, paging through the timeline, editing subject/body, and completing/reopening tasks. Optimistic-version conflicts reload the latest activity rather than replaying stale fields.
