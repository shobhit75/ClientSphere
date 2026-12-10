-- Give pipeline stages a stable creation timestamp for ordering and API responses.
ALTER TABLE pipeline_stages
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
