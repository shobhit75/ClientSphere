-- Optimistic concurrency for opportunity edits. Each successful business or team
-- mutation advances the version so stale clients cannot silently overwrite updates.
ALTER TABLE opportunities
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE opportunities
  ADD CONSTRAINT opportunities_version_positive_check
  CHECK (version >= 1);
