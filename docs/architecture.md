# Architecture and data ownership

## Service boundaries

| Component | Responsibility | Authoritative data |
|---|---|---|
| Next.js web | User interaction, navigation, forms and dashboards | None |
| Express API | Authentication, tenant membership, CRM commands and queries | CRM records and audit events |
| PostgreSQL | Durable relational store and integrity constraints | Persisted domain entities |
| FastAPI intelligence | Deterministic sales metrics first; model-assisted intelligence later | No CRM master records |
| Redis | Cache and retry-safe background queue transport | No authoritative business records |

The browser calls the versioned Express API. It does not connect directly to PostgreSQL or Redis. The Python service receives bounded analytics inputs and is protected by a server-side service token.

## Tenant and relationship model

- A user can belong to multiple organizations through organization_memberships.
- Every CRM entity includes organization_id.
- Composite foreign keys prevent links from connecting records across organizations.
- contact_companies models contacts associated with multiple companies.
- opportunity_team_members models multiple representatives collaborating on an opportunity.
- Lead email uniqueness is enforced within an organization.
- audit_events records the actor and important CRM changes.

## Authentication and authorization

The initial API uses an eight-hour signed, HttpOnly, SameSite=Lax cookie. The JWT contains the user and active organization identifiers. Every protected API request re-reads membership and user active state from PostgreSQL, so disabled membership is rejected even before token expiry. The API never accepts a role supplied by the browser.

This milestone does not yet implement refresh-token rotation, password reset, MFA, invitation flows, field-level permissions or full sharing rules. Those remain part of the access-control assessment.

## Request flow

1. User signs in through Next.js.
2. Express validates credentials and selects an active organization membership.
3. Express sets a signed HttpOnly session cookie.
4. Protected middleware verifies the token and re-checks membership in PostgreSQL.
5. The route scopes every CRM query by the authenticated organization.
6. Important writes and their audit events use the same database transaction.

## AI and agent controls

The intelligence API begins with deterministic calculations, not model output. Later model-backed workflows must use authorized records only, attach source references, enforce tool allowlists and require approval before writes. A model outage must not disable ordinary CRM workflows.
