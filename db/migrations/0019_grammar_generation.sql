-- Generation remains private to its requester until explicitly shared.
-- State holds immutable completed outputs and their evidence/progress traces.
CREATE TABLE IF NOT EXISTS dig4el_grammar (
  project_id UUID PRIMARY KEY REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dig4el_grammar_audit (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  actor_id UUID REFERENCES dig4el_auth_users(id) ON DELETE RESTRICT,
  run_id UUID NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('start','complete','fail','share','feedback')),
  version INTEGER NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dig4el_grammar_audit_project_idx ON dig4el_grammar_audit(project_id,id);
DROP TRIGGER IF EXISTS dig4el_grammar_audit_immutable ON dig4el_grammar_audit;
CREATE TRIGGER dig4el_grammar_audit_immutable BEFORE UPDATE OR DELETE ON dig4el_grammar_audit
  FOR EACH ROW EXECUTE FUNCTION dig4el_reject_permission_audit_mutation();
CREATE TABLE IF NOT EXISTS dig4el_grammar_feedback (
  project_id UUID NOT NULL REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  run_id UUID NOT NULL,
  actor_id UUID NOT NULL REFERENCES dig4el_auth_users(id) ON DELETE RESTRICT,
  ratings JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,run_id,actor_id)
);
