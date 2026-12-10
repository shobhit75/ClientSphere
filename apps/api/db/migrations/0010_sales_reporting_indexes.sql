-- Support time-windowed sales reports for managers and representatives.
CREATE INDEX IF NOT EXISTS leads_org_created_idx
  ON leads (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS leads_org_owner_created_idx
  ON leads (organization_id, owner_user_id, created_at DESC);

-- Only tasks participate in the reporting completion cohort.
CREATE INDEX IF NOT EXISTS activities_org_task_created_idx
  ON activities (organization_id, created_at DESC)
  WHERE kind = 'task';

CREATE INDEX IF NOT EXISTS activities_org_task_owner_created_idx
  ON activities (organization_id, owner_user_id, created_at DESC)
  WHERE kind = 'task';
