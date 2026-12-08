-- Keep attribution after a caretaker removes the source payload and attachment.
ALTER TABLE dig4el_contribution_audit
  DROP CONSTRAINT IF EXISTS dig4el_contribution_audit_source_id_fkey;
ALTER TABLE dig4el_contribution_audit
  ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'save'
    CHECK (action IN ('save', 'delete'));
