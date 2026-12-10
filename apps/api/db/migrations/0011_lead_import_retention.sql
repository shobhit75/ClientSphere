-- Retain import summaries while limiting storage of row-level CSV preview data.
CREATE TABLE lead_import_retention_policies (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  retention_days INTEGER NOT NULL DEFAULT 90
    CHECK (retention_days BETWEEN 30 AND 365),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO lead_import_retention_policies (organization_id)
SELECT id FROM organizations
ON CONFLICT (organization_id) DO NOTHING;

ALTER TABLE lead_import_jobs
  ADD COLUMN rows_purged_at TIMESTAMPTZ;

CREATE INDEX lead_import_jobs_retention_idx
  ON lead_import_jobs (organization_id, created_at)
  WHERE rows_purged_at IS NULL;
