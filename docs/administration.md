# Administration

The Admin page includes People and access, Storage explorer, Language
maintenance, OpenAI vector stores, Grammar seeds, and Concept names. The system
sections require an active DIG4EL system-administrator account. Project managers
continue to use their existing language access controls.

Apply migrations through **0019** with `npm run db:migrate`. Storage exports and
language maintenance also read grammar-generation history, so this migration is
required for administration even when no generation provider is configured.
The development memory store is temporary; use PostgreSQL for persistent administration.

## People and access

Create accounts with a display name and optional initial caretaker assignments,
search the account list, edit user type and caretaker assignments, clear all
caretaker assignments, or discard unsaved permission changes. Creation and initial
assignments are committed together. The account list displays failed sign-ins
since the last successful sign-in; tracking begins with this version.

Setup and password recovery use administrator-issued one-time tokens. Existing
account deletion and last-administrator protections remain in place. Changes are
saved explicitly per account rather than through v1's global YAML save operation.

## Storage explorer

Browse folders, filter names, inspect file size and modification time, download
individual files, download a current-folder ZIP, or prepare a complete application
data ZIP. The explorer contains:

- `files/`: persistent managed uploads. Upload files, explicitly allow overwrite,
  validate/reload/save JSON, delete individual files, or delete direct files in a
  folder while retaining subfolders. Deletion requires an exact typed phrase;
  stale versions and changed folder contents are rejected.
- `languages/`: live exports of each language workspace's roster, word splitting
  settings, saved sources, original attachments, inference state, and grammar
  runs, feedback and action audit. Grammar exports include private runs and traces.
- `configuration/`: concept display names and grammar seeds.

Live database exports are read-only in the explorer. Edit corpus content in
Contribute, grammar seeds in their editor, and remove workspace data in Language
maintenance. Managed uploads are separate from Contribute sources. This avoids
raw JSON changes bypassing source validation, review rules, or provenance.

Uploads are limited to 10 MiB and ZIP exports to 100 MiB / 10,000 entries. ZIP
exports contain application data, not passwords, sessions, API credentials,
complete historical database audit tables, or database restore instructions.
The grammar action audit is included; other audit exports remain limited. Maintain
normal PostgreSQL backups for full database recovery.

## Language maintenance

Inspect counts of sentence-pair sources and examples, questionnaires, reference
documents, inference output, grammar runs, and saved corrections. Reset pairs removes only
sentence-pair sources, including PLAID-imported pairs. Reset outputs removes the
current inference run while retaining accepted corrections, grammar history and audit history.

Delete a language workspace to remove its live sources, settings, inference, grammar state, and
access assignments. The workspace disappears from selectors. Catalogue language
identities and immutable history remain. Background workers and stale saves
cannot recreate data in a deleted workspace.

Scan for empty workspaces, select up to 200, then type the displayed confirmation
to remove them together. Empty means no sources of any kind, inference output,
grammar runs, or saved corrections. The server rechecks the previewed state before changing
anything. A changed workspace requires a new scan. Workspace maintenance does
not implicitly delete remote vector stores; its vector-store button opens the
matching `<language>_documents` name for review.

## OpenAI vector stores

Vector-store administration uses the same server-side key configuration as
grammar generation: the first nonempty trimmed value from `OPENAI_API_KEY`,
then `OPEN_AI_KEY` (the legacy v1 fallback). An exported variable inherited by
the server is enough; no duplicate in `.env.local` is needed. Restart the server
if it was launched without that variable. `OPENAI_PROJECT_ID` and
`OPENAI_ORGANIZATION_ID` remain optional. No key is exposed to the browser.
An unconfigured installation shows setup guidance.

Explicitly refresh to list stores and their file counts, storage usage, status,
and creation date. Inspect a store's files, optionally overriding its ID. Preview
deletion by ID, exact name with an optional ID to keep, all loaded stores, or
empty stores. Confirm the reviewed list with the displayed exact phrase. Plans
expire and belong to the administrator who requested them; stale store lists
require refresh. Empty stores are rechecked for files before deletion.

Operations record start, individual results, and completion. Partial failures
report successful and failed stores. OpenAI has no atomic compare-and-delete
operation, so remote changes during the final network interval cannot be
eliminated. Deleting a vector store does not delete original OpenAI Files.

## Grammar seeds and concept names

Grammar seeds start from the original v1 topics and guidance. Edit guidance,
rename or delete a topic, add a topic, explicitly overwrite an existing topic,
reload saved state, or download JSON. Saves check the current version to prevent
one administrator overwriting another's work. Tabs retain unsaved editor state
while navigating between sections.

Seeds are persistent shared guidance for grammar generation. Editing them does
not alter the current Bayesian inference pipeline or enable prose generation.
Concept display names retain their existing independent editor.

## v1 source

Parity was checked against `pages/File_explorer.py` in DIG4EL v1 revision
`841fd31724a785ed59d3650f09b6ea964ac006ff`. The native v2 adaptations above preserve
the application workflows while using PostgreSQL, existing access controls,
source validation, and one-time account tokens.

## Verification

On 2026-12-07, `npm run check` passed TypeScript, ESLint, the complete unit and
component suite, the production build, and all three HTTP smoke tests. Database
integration tests exercised isolated schemas or temporary tables for account
creation, grammar seeds, maintenance, storage, contribution, concept names, and
inference. Browser checks confirmed the authenticated admin sections load live
local data. OpenAI operations were tested with mocked API responses; no remote
vector stores were deleted.
