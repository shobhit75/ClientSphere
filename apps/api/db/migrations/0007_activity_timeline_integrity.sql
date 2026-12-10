-- Persist creator attribution and versioned edits for CRM activities.
ALTER TABLE activities
  ADD COLUMN created_by_user_id UUID;

UPDATE activities
SET created_by_user_id = owner_user_id
WHERE created_by_user_id IS NULL;

ALTER TABLE activities
  ALTER COLUMN created_by_user_id SET NOT NULL;

ALTER TABLE activities
  ADD CONSTRAINT activities_created_by_membership_fk
  FOREIGN KEY (organization_id, created_by_user_id)
  REFERENCES organization_memberships(organization_id, user_id);

ALTER TABLE activities
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE activities
  ADD CONSTRAINT activities_version_positive_check
  CHECK (version >= 1);

CREATE INDEX activities_org_opportunity_created_idx
  ON activities (organization_id, opportunity_id, created_at DESC, id DESC)
  WHERE opportunity_id IS NOT NULL;

CREATE INDEX activities_org_owner_due_idx
  ON activities (organization_id, owner_user_id, due_at ASC)
  WHERE kind = 'task' AND completed_at IS NULL;
