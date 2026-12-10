-- Support the common owner/team visibility predicates used by the opportunity API.
CREATE INDEX opportunities_org_owner_updated_idx
  ON opportunities (organization_id, owner_user_id, updated_at DESC);

CREATE INDEX opportunity_team_members_org_user_idx
  ON opportunity_team_members (organization_id, user_id, opportunity_id);

-- Keep direct SQL writes consistent with the API's explicit team permission model.
ALTER TABLE opportunity_team_members
  ADD CONSTRAINT opportunity_team_members_role_check
  CHECK (team_role IN ('collaborator', 'editor'))
  NOT VALID;

ALTER TABLE opportunity_team_members
  VALIDATE CONSTRAINT opportunity_team_members_role_check;
