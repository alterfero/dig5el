CREATE TABLE IF NOT EXISTS dig4el_vector_store_audit (
  id bigserial PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES dig4el_auth_users(id),
  operation_id uuid NOT NULL,
  scope text NOT NULL,
  store_ids jsonb NOT NULL,
  outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
