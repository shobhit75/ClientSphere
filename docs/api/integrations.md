# CRM external integrations API

All management routes require an authenticated session with the `crm_admin` or `sales_manager` role. Data and idempotency keys are scoped to the active organization.

## Create a webhook registration

`POST /api/v1/integrations/webhooks`

~~~json
{ "name": "Website lead form", "kind": "lead_capture" }
~~~

Supported kinds: `lead_capture` and `telephony`. The response includes a random `secret` once. The server stores only its SHA-256 hash. Copy the key into the source system's secret store; it cannot be read back from ClientSphere. Disable a registration with:

~~~json
{ "expectedVersion": 1, "isEnabled": false }
~~~

`PATCH /api/v1/integrations/webhooks/:webhookId` uses optimistic versioning. `GET /api/v1/integrations/webhooks` lists registrations without secrets or hashes.

## Inbound lead capture

`POST /api/v1/integrations/inbound/:webhookId/events`

Headers:
- `X-Integration-Key: <one-time-issued-secret>`
- `X-Provider-Event-Id: <stable-provider-event-id>`

Body:

~~~json
{
  "firstName": "Asha",
  "lastName": "Sharma",
  "email": "asha@example.test",
  "companyName": "Northwind",
  "jobTitle": "Buyer",
  "source": "website"
}
~~~

The email is normalized for the existing organization-scoped uniqueness constraint. A different event ID with the same normalized email is stored as an ignored duplicate and returns the existing lead reference; it does not silently merge records. A replay of the same provider event ID returns the original result without another lead or activity being created.

## Telephony call completion

Use a `telephony` registration with:

~~~json
{
  "eventType": "call.completed",
  "leadId": "00000000-0000-4000-8000-000000000001",
  "direction": "inbound",
  "summary": "Asked about product pricing."
}
~~~

The lead must belong to the same organization as the webhook registration. A call activity and audit event are created transactionally. Duplicate provider event IDs do not create another activity.

Webhook requests must include the one-time high-entropy key in `X-Integration-Key`, a stable `X-Provider-Event-Id`, a Unix-seconds `X-Webhook-Timestamp`, and an `X-Webhook-Signature` value in the form `sha256=<hex>`. The signature is HMAC-SHA256 using the integration key over the exact bytes `timestamp + "." + raw JSON body`. The server verifies the signature using a constant-time comparison and rejects timestamps more than five minutes from server time. The key is checked against a stored SHA-256 hash; its plaintext is not persisted. Duplicate provider event IDs are still deduplicated transactionally even when a request has a valid signature. Use HTTPS at ingress and retain the key in the provider's secret store.

## Email and calendar sandbox outbox

`POST /api/v1/integrations/deliveries` requires an `Idempotency-Key` header (8–128 safe characters).

Email:

~~~json
{
  "channel": "email",
  "to": "buyer@example.test",
  "subject": "Thanks for your interest",
  "text": "A sandbox-only follow-up."
}
~~~

Calendar:

~~~json
{
  "channel": "calendar",
  "title": "Discovery call",
  "startsAt": "2027-01-15T10:00:00Z",
  "endsAt": "2027-01-15T10:30:00Z",
  "attendees": ["buyer@example.test"]
}
~~~

The same idempotency key and payload return the existing delivery. Reusing the key with a different payload returns `409 IDEMPOTENCY_KEY_REUSED`. `GET /api/v1/integrations/deliveries` returns organization-scoped history.

The worker processes the PostgreSQL outbox and records a simulated sandbox receipt. **No real email is sent and no calendar invitation is created.** There are no provider credentials, OAuth connections or external network calls in this slice.

## Security boundaries and remaining work

- Only CRM admins and sales managers can create/disable webhook registrations or queue outbound sandbox requests.
- Webhook keys are returned once, stored as SHA-256 hashes and redacted from HTTP request logs.
- Inbound provider IDs, webhook IDs, lead IDs and delivery idempotency keys are scoped and checked against the tenant.
- Provider event payloads are not retained wholesale; receipts store normalized outcome metadata.
- Vendor-specific signature/timestamp verification, OAuth, production email/calendar providers, telephony provider setup, rate limiting at the edge and a management UI remain future work.

## Example sender signing code (Node.js)

~~~js
import { createHmac } from "node:crypto";

const timestamp = String(Math.floor(Date.now() / 1000));
const rawBody = JSON.stringify(payload);
const signature = createHmac("sha256", integrationKey)
  .update(timestamp + "." + rawBody)
  .digest("hex");

await fetch(endpointUrl, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-integration-key": integrationKey,
    "x-provider-event-id": providerEventId,
    "x-webhook-timestamp": timestamp,
    "x-webhook-signature": "sha256=" + signature,
  },
  body: rawBody,
});
~~~

Do not parse and re-serialize JSON between signing and sending. HMAC covers the exact raw request bytes. The `/integrations` page lets admins and sales managers create or disable endpoints, copy the one-time secret, queue email/calendar sandbox jobs and inspect delivery history.