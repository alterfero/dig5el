-- Index progress is independent of source revisions. Keep provider references after
-- source deletion until asynchronous cleanup succeeds; do not cascade this state.
CREATE TABLE IF NOT EXISTS dig4el_document_indexes (
  project_id UUID PRIMARY KEY REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
