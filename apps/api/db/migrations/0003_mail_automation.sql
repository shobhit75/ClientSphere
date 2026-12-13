-- Mail Automation: per-user Gmail sender, scheduled/recurring emails, delivery history.

CREATE TABLE IF NOT EXISTS mail_accounts (
  organization_id UUID NOT NULL,
  user_id UUID NOT NULL,
  smtp_email VARCHAR(255) NOT NULL,
  -- AES-256-GCM envelope ("v1:iv:tag:ciphertext"); the plaintext app password is never stored.
  encrypted_app_password TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, user_id)
    REFERENCES organization_memberships(organization_id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mail_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  recipients TEXT[] NOT NULL,
  recurrence VARCHAR(16) NOT NULL DEFAULT 'none'
    CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  recurrence_ends_at TIMESTAMPTZ,
  -- First scheduled time. Recurrences are computed from the anchor so a monthly
  -- mail on the 31st does not drift to the 28th after February.
  anchor_at TIMESTAMPTZ NOT NULL,
  next_run_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'processing', 'completed', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_sent_at TIMESTAMPTZ,
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, owner_user_id)
    REFERENCES organization_memberships(organization_id, user_id) ON DELETE CASCADE,
  CHECK (cardinality(recipients) BETWEEN 1 AND 50)
);
CREATE INDEX IF NOT EXISTS mail_schedules_due_idx
  ON mail_schedules (next_run_at) WHERE status IN ('scheduled', 'processing');
CREATE INDEX IF NOT EXISTS mail_schedules_org_idx
  ON mail_schedules (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mail_send_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES mail_schedules(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('sent', 'failed')),
  message_id TEXT,
  error TEXT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_send_log_schedule_idx
  ON mail_send_log (schedule_id, attempted_at DESC);
