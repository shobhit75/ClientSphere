-- Pipeline and stage lifecycle plus a database-level pipeline/stage ownership guarantee.
ALTER TABLE pipelines
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE pipeline_stages
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- PostgreSQL requires an exact unique key for a composite foreign key target.
ALTER TABLE pipeline_stages
  ADD CONSTRAINT pipeline_stages_org_pipeline_id_key
  UNIQUE (organization_id, pipeline_id, id);

-- A stage is valid only inside the same organization AND pipeline as its opportunity.
-- The existing organization-only stage FK could not prevent a stage from a different
-- pipeline in the same organization.
ALTER TABLE opportunities
  DROP CONSTRAINT IF EXISTS opportunities_organization_id_stage_id_fkey;

ALTER TABLE opportunities
  ADD CONSTRAINT opportunities_org_pipeline_stage_fk
  FOREIGN KEY (organization_id, pipeline_id, stage_id)
  REFERENCES pipeline_stages (organization_id, pipeline_id, id)
  ON DELETE RESTRICT
  NOT VALID;

ALTER TABLE opportunities
  VALIDATE CONSTRAINT opportunities_org_pipeline_stage_fk;

-- One active default pipeline per organization.
CREATE UNIQUE INDEX pipelines_one_default_per_org_idx
  ON pipelines (organization_id)
  WHERE is_default = TRUE;

ALTER TABLE pipeline_stages
  ADD CONSTRAINT pipeline_stages_closed_state_check
  CHECK (NOT (is_closed_won AND is_closed_lost))
  NOT VALID;

ALTER TABLE pipeline_stages
  VALIDATE CONSTRAINT pipeline_stages_closed_state_check;

CREATE INDEX pipeline_stages_org_active_position_idx
  ON pipeline_stages (organization_id, pipeline_id, is_active, position);
