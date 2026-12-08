-- Current shared run and retained caretaker corrections, plus immutable review history.
CREATE TABLE IF NOT EXISTS dig4el_inference (
  project_id UUID PRIMARY KEY REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dig4el_inference_audit (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  actor_id UUID REFERENCES dig4el_auth_users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('start', 'correct', 'accept', 'complete', 'fail')),
  state JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dig4el_inference_audit_project_idx ON dig4el_inference_audit(project_id, id);

DROP TRIGGER IF EXISTS dig4el_inference_audit_immutable ON dig4el_inference_audit;
CREATE TRIGGER dig4el_inference_audit_immutable
  BEFORE UPDATE OR DELETE ON dig4el_inference_audit
  FOR EACH ROW EXECUTE FUNCTION dig4el_reject_permission_audit_mutation();
