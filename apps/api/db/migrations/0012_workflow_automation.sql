-- Tenant-scoped CRM workflow rules, durable trigger events and retryable executions.
CREATE TABLE crm_automations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL,
  name VARCHAR(120) NOT NULL,
  trigger_type VARCHAR(40) NOT NULL CHECK (trigger_type IN ('lead.created', 'lead.status_changed')),
  conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  action_type VARCHAR(40) NOT NULL CHECK (action_type IN ('create_task', 'set_lead_status')),
  action_config JSONB NOT NULL,
  delay_seconds INTEGER NOT NULL DEFAULT 0 CHECK (delay_seconds BETWEEN 0 AND 86400),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, created_by_user_id) REFERENCES organization_memberships(organization_id, user_id)
);

CREATE TABLE automation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_type VARCHAR(40) NOT NULL CHECK (event_type IN ('lead.created', 'lead.status_changed')),
  entity_type VARCHAR(20) NOT NULL CHECK (entity_type = 'lead'),
  entity_id UUID NOT NULL,
  payload JSONB NOT NULL,
  causation_event_id UUID,
  automation_path JSONB NOT NULL DEFAULT '[]'::jsonb,
  depth INTEGER NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);

CREATE TABLE automation_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  automation_id UUID NOT NULL,
  event_id UUID NOT NULL,
  action_snapshot JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'skipped')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 5),
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at TIMESTAMPTZ,
  last_error VARCHAR(1000),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, automation_id, event_id),
  FOREIGN KEY (organization_id, automation_id) REFERENCES crm_automations(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, event_id) REFERENCES automation_events(organization_id, id) ON DELETE CASCADE,
  CHECK (
    (status = 'running' AND locked_at IS NOT NULL AND finished_at IS NULL)
    OR (status IN ('queued', 'failed', 'succeeded', 'skipped') AND locked_at IS NULL)
  )
);

CREATE INDEX crm_automations_org_trigger_idx ON crm_automations (organization_id, trigger_type) WHERE is_enabled = TRUE;
CREATE INDEX automation_events_org_entity_idx ON automation_events (organization_id, entity_type, entity_id, created_at DESC);
CREATE INDEX automation_executions_due_idx ON automation_executions (run_after, created_at) WHERE status IN ('queued', 'running');
CREATE INDEX automation_executions_org_history_idx ON automation_executions (organization_id, created_at DESC);
