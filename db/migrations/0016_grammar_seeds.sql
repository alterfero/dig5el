CREATE TABLE IF NOT EXISTS dig4el_grammar_seeds (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  seeds jsonb NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dig4el_grammar_seed_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES dig4el_auth_users(id),
  action text NOT NULL,
  topic text NOT NULL,
  version integer NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
