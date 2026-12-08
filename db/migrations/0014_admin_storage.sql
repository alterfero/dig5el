CREATE TABLE IF NOT EXISTS dig4el_admin_files (
  path text PRIMARY KEY,
  content bytea NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES dig4el_auth_users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS dig4el_admin_file_audit (
  id bigserial PRIMARY KEY,
  path text NOT NULL,
  action text NOT NULL CHECK (action IN ('save', 'delete')),
  version integer NOT NULL,
  actor_id uuid REFERENCES dig4el_auth_users(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
