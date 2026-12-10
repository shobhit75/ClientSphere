-- Index lead/contact timelines for tenant-safe keyset-stable pagination and kind filters.
CREATE INDEX activities_org_lead_created_idx
  ON activities (organization_id, lead_id, created_at DESC, id DESC)
  WHERE lead_id IS NOT NULL;

CREATE INDEX activities_org_contact_created_idx
  ON activities (organization_id, contact_id, created_at DESC, id DESC)
  WHERE contact_id IS NOT NULL;

CREATE INDEX activities_org_lead_kind_created_idx
  ON activities (organization_id, lead_id, kind, created_at DESC, id DESC)
  WHERE lead_id IS NOT NULL;

CREATE INDEX activities_org_contact_kind_created_idx
  ON activities (organization_id, contact_id, kind, created_at DESC, id DESC)
  WHERE contact_id IS NOT NULL;
