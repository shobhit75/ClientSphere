-- Tenant-scoped inbound integration credentials, deduplicated webhook receipts and sandbox outbox.
CREATE TABLE crm_webhook_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL,
  name VARCHAR(120) NOT NULL,
  integration_kind VARCHAR(24) NOT NULL CHECK (integration_kind IN ('lead_capture', 'telephony')),
  token_hash CHAR(64) NOT NULL UNIQUE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  last_received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, created_by_user_id)
    REFERENCES organization_memberships(organization_id, user_id)
);

CREATE TABLE crm_integration_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  integration_id UUID NOT NULL,
  provider_event_id VARCHAR(200) NOT NULL,
  event_type VARCHAR(60) NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('processed', 'ignored')),
  entity_type VARCHAR(24),
  entity_id UUID,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (integration_id, provider_event_id),
  FOREIGN KEY (organization_id, integration_id)
    REFERENCES crm_webhook_integrations(organization_id, id) ON DELETE CASCADE
);

CREATE TABLE crm_integration_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('email', 'calendar')),
  provider VARCHAR(16) NOT NULL DEFAULT 'sandbox' CHECK (provider = 'sandbox'),
  idempotency_key VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  locked_at TIMESTAMPTZ,
  result JSONB,
  last_error VARCHAR(1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, requested_by_user_id)
    REFERENCES organization_memberships(organization_id, user_id),
  CHECK (
    (status = 'running' AND locked_at IS NOT NULL AND finished_at IS NULL)
    OR (status IN ('queued', 'succeeded', 'failed') AND locked_at IS NULL)
  )
);

CREATE INDEX crm_webhook_integrations_org_idx
  ON crm_webhook_integrations (organization_id, created_at DESC);
CREATE INDEX crm_integration_events_org_history_idx
  ON crm_integration_events (organization_id, received_at DESC);
CREATE INDEX crm_integration_deliveries_due_idx
  ON crm_integration_deliveries (created_at, id) WHERE status IN ('queued', 'running');
CREATE INDEX crm_integration_deliveries_org_history_idx
  ON crm_integration_deliveries (organization_id, created_at DESC);
