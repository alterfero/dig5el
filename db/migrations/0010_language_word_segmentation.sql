CREATE TABLE IF NOT EXISTS dig4el_contribution_settings (
  project_id UUID PRIMARY KEY REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  segmentation JSONB NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_by UUID REFERENCES dig4el_auth_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dig4el_contribution_settings_audit (
  id BIGSERIAL PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES dig4el_language_projects(id) ON DELETE RESTRICT,
  actor_id UUID REFERENCES dig4el_auth_users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL,
  segmentation JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(project_id, version)
);
