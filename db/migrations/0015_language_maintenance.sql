-- Keep project references for immutable history while removing a workspace
-- from all live rosters. Source/settings/inference audits remain intact.
ALTER TABLE dig4el_language_projects ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS dig4el_maintenance_audit (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  actor_id UUID NOT NULL REFERENCES dig4el_auth_users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('resetPairs', 'resetOutputs', 'deleteProject', 'deleteEmpty')),
  snapshot JSONB NOT NULL,
  request_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS dig4el_maintenance_audit_immutable ON dig4el_maintenance_audit;
CREATE TRIGGER dig4el_maintenance_audit_immutable BEFORE UPDATE OR DELETE ON dig4el_maintenance_audit
  FOR EACH ROW EXECUTE FUNCTION dig4el_reject_permission_audit_mutation();

-- An already-authorized source save or inference worker must not resurrect
-- data after a concurrent workspace deletion. Writers already share the
-- project advisory lock used by maintenance; the row lock also covers members.
CREATE OR REPLACE FUNCTION dig4el_require_active_language_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM dig4el_language_projects WHERE id = NEW.project_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Language workspace is no longer available' USING ERRCODE = '23503'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS dig4el_active_contribution_project ON dig4el_contribution_sources;
CREATE TRIGGER dig4el_active_contribution_project BEFORE INSERT OR UPDATE ON dig4el_contribution_sources
  FOR EACH ROW EXECUTE FUNCTION dig4el_require_active_language_project();
DROP TRIGGER IF EXISTS dig4el_active_settings_project ON dig4el_contribution_settings;
CREATE TRIGGER dig4el_active_settings_project BEFORE INSERT OR UPDATE ON dig4el_contribution_settings
  FOR EACH ROW EXECUTE FUNCTION dig4el_require_active_language_project();
DROP TRIGGER IF EXISTS dig4el_active_inference_project ON dig4el_inference;
CREATE TRIGGER dig4el_active_inference_project BEFORE INSERT OR UPDATE ON dig4el_inference
  FOR EACH ROW EXECUTE FUNCTION dig4el_require_active_language_project();
DROP TRIGGER IF EXISTS dig4el_active_membership_project ON dig4el_language_project_memberships;
CREATE TRIGGER dig4el_active_membership_project BEFORE INSERT OR UPDATE ON dig4el_language_project_memberships
  FOR EACH ROW EXECUTE FUNCTION dig4el_require_active_language_project();
