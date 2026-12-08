-- v1 descriptions are bundled defaults. Store administrator edits separately
-- so future migrations never overwrite a customized label.
CREATE TABLE IF NOT EXISTS dig4el_concept_names (
  concept_key TEXT PRIMARY KEY CHECK (length(concept_key) BETWEEN 1 AND 300),
  concept TEXT NOT NULL CHECK (length(concept) BETWEEN 1 AND 300),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 1000),
  version INTEGER NOT NULL CHECK (version > 0),
  updated_by UUID REFERENCES dig4el_auth_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
