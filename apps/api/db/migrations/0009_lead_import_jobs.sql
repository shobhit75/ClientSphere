-- Durable, tenant-scoped lead-import previews and idempotent commit history.
CREATE TABLE lead_import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL,
  idempotency_key UUID NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  csv_sha256 CHAR(64) NOT NULL,
  mapping JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'previewed'
    CHECK (status IN ('previewed', 'committed')),
  total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
  valid_rows INTEGER NOT NULL CHECK (valid_rows >= 0),
  invalid_rows INTEGER NOT NULL CHECK (invalid_rows >= 0),
  duplicate_rows INTEGER NOT NULL CHECK (duplicate_rows >= 0),
  imported_rows INTEGER NOT NULL DEFAULT 0 CHECK (imported_rows >= 0),
  skipped_rows INTEGER NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_at TIMESTAMPTZ,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, created_by_user_id)
    REFERENCES organization_memberships(organization_id, user_id),
  CHECK (valid_rows + invalid_rows + duplicate_rows = total_rows),
  CHECK (
    (status = 'previewed' AND committed_at IS NULL AND result IS NULL)
    OR
    (status = 'committed' AND committed_at IS NOT NULL AND result IS NOT NULL)
  )
);

CREATE TABLE lead_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  import_job_id UUID NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number >= 2),
  mapped_data JSONB NOT NULL,
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('valid', 'invalid', 'duplicate', 'imported')),
  errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  duplicate_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_lead_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, import_job_id, row_number),
  FOREIGN KEY (organization_id, import_job_id)
    REFERENCES lead_import_jobs(organization_id, id) ON DELETE CASCADE,
  -- Keep the imported ID as historical metadata; lead deletion must not be blocked.
  CHECK (
    (status = 'imported' AND imported_lead_id IS NOT NULL)
    OR
    (status <> 'imported' AND imported_lead_id IS NULL)
  )
);

CREATE INDEX lead_import_jobs_org_created_idx
  ON lead_import_jobs (organization_id, created_at DESC, id DESC);

CREATE INDEX lead_import_rows_job_status_idx
  ON lead_import_rows (organization_id, import_job_id, status, row_number);

CREATE INDEX lead_import_rows_imported_lead_idx
  ON lead_import_rows (organization_id, imported_lead_id)
  WHERE imported_lead_id IS NOT NULL;
