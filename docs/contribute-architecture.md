# Contribute technical reference

Implementation checked **2026-09-25**. The active boundary is
[ADR 0002](adr/0002-independent-projects-and-file-import.md). See the
[user guide](contribute.md) for interaction and import instructions.

## Components and responsibilities

| Location | Responsibility |
| --- | --- |
| `app/contribute/page.tsx` | Authenticate the page request; load accessible DIG4EL projects and template summaries. |
| `components/contribute/contribute-screen.tsx` | Project/tab state, source lists, in-memory drafts, save/conflict/session handling and DCQ imports. |
| `components/contribute/source-editor.tsx` | Source metadata, questionnaire and pair editing, positional word links, caretaker review, original downloads. |
| `components/contribute/word-meaning-matcher.tsx` | Shared vertical matching board, pointer/tap/keyboard connections, responsive SVG wires, progress, disconnect and single-step undo. |
| `components/contribute/word-separator-settings.tsx`, `lib/contribute/segmentation.ts` | Language separator controls, preview, bounded literal delimiters, and shared tokenization. |
| `components/contribute/import-panel.tsx` | File selection, mapping, preview, inclusion, document batches. Parsing happens in the browser before saving. |
| `lib/contribute/model.ts` | Shared source/row types and progress calculations. |
| `lib/contribute/imports.ts` | File parsers, original attachment encoding, preview checks and downloads. |
| `lib/contribute/validation.ts` | Source shape validation and save-size limit. |
| `server/contribute/routes.ts` | Authentication, current authorization, CSRF, immutable originals and versioned writes. |
| `server/contribute/store.ts` | PostgreSQL and process-memory persistence adapters. |
| `server/contribute/document-index.ts`, `server/contribute/document-index-store.ts` | Provider processing, reusable project index, persisted per-file state and concurrency control. |
| `components/contribute/use-document-index.ts`, `components/contribute/document-index-status.tsx` | Status polling, explicit state labels and per-file start/retry controls. |
| `server/contribute/templates.ts` | Server-side questionnaire imports. Full templates are fetched individually. |
| `i18n/contribute.ts`, `app/contribute/contribute.css` | Typed English/French copy and responsive workspace styling. |

Inactive tabs and visited projects remain mounted so switching preserves state.
There is one shared draft per source ID within a project; the PLAID and Sentence
pairs tabs are views of that same record. The selected example is component
state and may reset when opening a different source. A staged import can be
lost when its add panel is closed; it is not an independently saved draft.

## Source model

`Source.kind` is `questionnaires`, `pairs`, or `documents`. PLAID is a view over
sources whose `originKind` is `plaid-export`; imported PLAID sources are pairs.
Other origins are `manual` and `upload`. A source has a UUID, title, contributor,
origin, permitted-use text, reference/target language labels, context, and rows.

Each row has an ID unique within the source, reference and target text, speaker,
notes, grammatical description, concepts, word links, and a local `checked`
flag. Questionnaire rows retain legacy utterance IDs. Other rows use UUIDs.
Links store zero-based positions in the target text split using the source's
`wordSegmentation` snapshot (`splitOnWhitespace` and literal `separators`). Older
sources without this field default to whitespace only. Punctuation/apostrophes
stay within words unless explicitly selected. Editing target text through the
UI clears its links and review. Review requires nonempty text on both sides.

Optional `Sentence.glosses` stores read-only FLEx evidence directly with its pair:
`{ baseline, baselineLanguage, words }`. Ordered words have `text`, language-tagged
`glosses`, and ordered `morphemes`; each morpheme has language-tagged `forms` and
`glosses`, plus its exported `type`. Empty entries retain alignment, including
punctuation and partially glossed sentences. All gloss languages are retained
independently of the chosen phrase-level free translation. Phrase `gls` items
remain free translations; only word/morph `gls` items populate this field.
The baseline snapshot anchors evidence across local text/separator changes.
Future inference can consume this data without parsing XML; no inference is
implemented. Sources without this optional field remain valid. Previously
imported files must be reimported to extract structured glosses.

Optional `original` payloads preserve imported structures; attachments contain
`name`, `mediaType`, and base64 bytes. A TXT `textPreview` is capped at 100,000
characters. These payloads may contain linguistic material and contributor
details; they remain protected by project access and are omitted from list
responses. Full schema definitions are in `lib/contribute/model.ts`.

## HTTP contract

All endpoints use DIG4EL local sessions and the common no-store JSON response
helpers. Successful responses are `{ data, meta: { requestId } }`; errors contain
`{ error: { code, message, requestId, retryable } }`.

| Method and route | `data` on success |
| --- | --- |
| `GET /api/contribute/projects/:projectId/sources` | `{ sources: SourceSummary[], settings: LanguageSettings, persistent: boolean }` |
| `GET /api/contribute/projects/:projectId/settings` | `{ segmentation: WordSegmentation, version: number }` (version 0 before customization). |
| `PUT /api/contribute/projects/:projectId/settings` | `{ settings: LanguageSettings, sources: SourceSummary[] }`; accepts `{ segmentation, version }`. |
| `GET /api/contribute/projects/:projectId/sources/:sourceId` | `{ source: Source, version: number, updatedAt: string }` |
| `PUT /api/contribute/projects/:projectId/sources/:sourceId` | The same saved-source shape; 201 on creation, 200 on update or unchanged retry. |
| `DELETE /api/contribute/projects/:projectId/sources/:sourceId` | `{ deleted: true }`; requires caretaker capability and `{ version: number }` matching the saved version. |
| `GET /api/contribute/projects/:projectId/documents/indexing` | `{ configured: boolean, documents: Record<string, DocumentIndexStatus> }`; provider IDs remain server-side. |
| `POST /api/contribute/projects/:projectId/documents/:sourceId/indexing` | `{ status: DocumentIndexStatus }`; 202 when queued, otherwise 200. Requires write access and CSRF protection. |
| `GET /api/contribute/questionnaires/:templateId` | `{ template: QuestionnaireTemplate }`; `templateId` is the bundled template UID. |

PUT requires `Content-Type: application/json`, the trusted same-origin request,
and an `x-dig4el-csrf` header from the current authenticated session. Its body is
`{ source: Source, version: number }`. Send version `0` to create; otherwise send
the last saved version. It replaces the complete editable snapshot, not a patch.
The client refreshes `/api/auth/session` before each save so reauthentication in
another tab can recover an existing draft.

DELETE uses the same origin, CSRF and JSON requirements, with a positive version
and a 1 KiB body limit. An intervening edit returns 409. Deleting an already
absent source returns 200, so a lost success response can be retried safely.
Only a writer/maintainer with current caretaker capability can delete; system
administrator status alone does not grant deletion rights. The client confirms
the source title, refreshes the session, and removes shared drafts/list entries
only after success. Unsaved version-0 drafts are discarded locally.

Project/source identifiers must be UUIDs. The source ID must match the route,
and its target language must equal the current language-project name. Updates
cannot change kind or origin kind. The server preserves the saved original and
attachment, plus original row payloads and gloss evidence for matching row IDs. It reopens review
when an already reviewed row changes, and requires caretaker authority when a
row becomes reviewed. Permissions are checked from current membership on every
request; the browser's initial role is only presentation state.

Readers may GET project sources; writers/maintainers may PUT. A system
administrator can GET any project's sources without membership, but requires
writer/maintainer membership to PUT and caretaker capability to mark review.
Questionnaire-template GET requires authentication, not project membership.

Settings use the same read/write permissions, same-origin checks and CSRF proof.
They accept at most 50 distinct, nonempty literal separators of up to 20 UTF-16
code units without whitespace/control characters, plus a whitespace toggle.
Both preview and annotation validation use the same splitter, escaping regex
metacharacters and matching longer separators first. Source writes must match
the saved language rules or return 409.

Relevant responses are 400 for invalid data or an oversized save, 401 for a
missing/expired session, 403 for access/origin/CSRF failure, 404 for an absent
source/template, 409 for a stale version or conflicting creation, and 500 for
an unexpected failure. Missing auth configuration returns 503. List responses
are metadata-only but currently unpaginated. There is no history,
attachment-streaming, or bulk-save endpoint.

## Persistence and concurrency

Migration [0009](../db/migrations/0009_contribution_sources.sql) adds:

- `dig4el_contribution_sources`: project reference, latest JSONB source payload,
  integer version, creator/updater references, and update time.
- `dig4el_contribution_audit`: source/project/actor references, saved version,
  and timestamp, unique by source/version.

Creation uses an insert that fails on an existing ID. Updates condition on both
project/ID and the expected version. A successful write increments the version
and inserts its audit record in one transaction; either both commit or neither
does. The route returns the existing result without another audit entry for an
unchanged retry. This is not a general operation ledger or automatic merge.

Migration [0013](../db/migrations/0013_source_deletion.sql) allows audit entries
to outlive their source and adds a save/delete action (existing rows default to
save). Deletion locks the language space, checks the version, removes the payload
and attachment, and records the actor and next version in the same transaction.
Existing save history remains. Stale saves, including creation retries with the
deleted ID, cannot recreate it. Lists and inference input queries automatically
exclude the removed record. Apply this migration before enabling deletion.

Only the **latest editable payload** is stored. Audit entries record who saved
which version and when; they do not contain old snapshots or diffs. There is no
revision restore or audit-viewer UI. Imported originals remain available but
do not represent prior edits. Database backups are still needed for recovery.

The PostgreSQL adapter has a separate pool with a maximum of three connections
per auth runtime. Development/tests can use an in-process memory adapter when
the auth runtime has no database. It is not persistent across restarts and is
not available for staging/production fallback.

## Reference-document vectorization

Migration [0020](../db/migrations/0020_document_indexing.sql) adds persisted
document-indexing state. Saving a reference document initiates preparation;
existing saved documents can be indexed through the dedicated POST action.
The GET status endpoint lets the Contribute interface refresh progress without
reloading a source or overwriting an unsaved metadata draft. Read access is
required to inspect status; processing actions require current project write
access, same-origin validation and a renewed CSRF proof.

The original is uploaded to OpenAI Files with `purpose=assistants`, then attached
to a persistent vector store scoped to the project. Server-owned source and
provider identifiers keep file association separate from display filenames.
The saved original and its search readiness are distinct: a successful source
save must not be displayed as successful vectorization. Each file reaches ready
only after the provider confirms completion. Failed processing remains visible
and retryable, while the saved source remains available for download. Grammar
generation reuses the prepared project index, filters retrieval by the current
source IDs, and validates returned hit and citation file IDs against that
snapshot. Removed or unrelated provider files cannot silently contribute.

`DocumentIndexStatus` contains `status`, a bounded error category, `updatedAt`,
`startedAt` and `completedAt`. Processing states are `queued`, `uploading`,
`indexing`, `ready`, `failed` and `unavailable`. Unsaved documents, saved documents
without an index record, and failed status requests have separate presentation
states; none is presented as ready. The interface polls every two seconds while
work is active and every fifteen seconds otherwise, and cancels status requests
when their workspace becomes inactive.

The index uses content hashes and fenced worker leases to avoid duplicate
uploads and prevent a late worker from overwriting a newer attempt. An unchanged
original reuses its provider file; retrying an in-progress ingestion resumes
checking that file. Metadata edits do not re-upload it. Each worker renews a
two-minute lease while processing. If the server stops or the lease expires,
the next status check marks the operation interrupted; a contributor explicitly
retries it. Provider polling is bounded and reports timeout instead of displaying
an indefinite success or spinner.

The project store and uploaded files do not have a one-day expiry. Deleting a
source invalidates its index entry and schedules provider-file cleanup; deleting
the last indexed source also schedules removal of its vector store. Cleanup
failures are retained for retry on a later indexing, status refresh or removal
operation. Administrative project deletion schedules removal of its index and
files. Opening language maintenance as an administrator also sweeps deleted
projects, recovering cleanup interrupted by a provider outage or server restart.
Provider IDs are scoped to the configured credentials, project and organization;
changing that configuration invalidates readiness rather than using or deleting
resources under a different scope.

The v1 baseline is revision `841fd31724a785ed59d3650f09b6ea964ac006ff`.
`pages/dashboard.py:458–625` performs upload, staging and vectorization, saves the
language vector-store ID in `info.json`, and displays staged/vectorized columns.
`libs/openai_vector_store_utils.py:32–40` uploads Files;
`:178–184` calls `file_batches.create_and_poll`; and
`pages/generate_grammar.py:806` reuses the store. V2 retains that reusable
workflow but replaces filename-based global file matching and membership-only
success flags with project/source association and per-file processing status.
It also makes progress and retry available in the contribution interface rather
than hiding the explicit check behind v1's administrator verbosity option.

The existing server OpenAI configuration is shared with generation and vector
administration: `OPENAI_API_KEY`, falling back to `OPEN_AI_KEY`, plus optional
`OPENAI_PROJECT_ID` and `OPENAI_ORGANIZATION_ID`. These credentials never enter
browser state. Without a configured key, originals can still be saved and the
interface reports that vectorization is unavailable.

## Migration and operational checks

Migration [0010](../db/migrations/0010_language_word_segmentation.sql) adds
versioned language settings and an audit containing the actor and rules. A
settings save locks the language space, updates all its sources and their
versions, and audits these changes in one transaction. Source saves use the
same transaction lock, including creation before any settings record exists.
Only rows with different word sequences lose links and review. Open drafts can
advance their base revision only when the settings save was the sole intervening
change; other edits produce a conflict. Originals are retained.

Run `npm run db:migrate` with the intended `DATABASE_URL` before using shared
saving. The runner loads `.env.local`, reads all numbered SQL files in order,
and runs their idempotent statements in a single transaction. It does not keep
a separate migration-version ledger or provide a down-migration command.
The local configured database includes the separator settings tables and the
concept-name table (0011, applied 2026-10-08); another installation still needs
to run the migrations.

Concept display labels are shared across projects. The bundled v1 descriptions
provide defaults; `dig4el_concept_names` stores administrator overrides with a
version and editor attribution. `/api/admin/concept-names` requires system
administrator access, and updates also require same-origin CSRF protection.
The source-list response carries the current labels to Contribute. Rendering
looks up names without changing source concepts, word-link keys, or exports.

`/api/health/ready` currently checks auth/administration tables only, not the
contribution tables. After deployment, also open Contribute with a suitable
account, list sources, save a small source, and confirm it survives a reload.
Production hosting, backup/restore, realistic large-corpus performance, and
deployed PLAID export compatibility have not been verified in this work.

## Validation and implementation limits

Parsers reject malformed XML and DTD/entity declarations, malformed tabular
quoting, invalid source copies, and unsupported formats. The server separately
validates full source shape, duplicate row IDs, word-position bounds, and the
20 MiB request limit. File extensions drive document-type acceptance; the
application does not parse PDF/DOCX contents or scan attachments.

CSV/TSV previews only map the two chosen text columns. FLEx imports map the
documented sentence fields and read-only word/morpheme gloss evidence. Other
annotations survive in originals, not as editable semantic data. Duplicate
checks currently apply only within the file.
No cross-source deduplication, external-language-code validation, media player,
or export of edited text back to FLEx exists. Reference-document indexing and
grammar-generation retrieval use OpenAI; local extraction and OCR are not
implemented.

Original attachments may expand beyond the save limit when base64 encoding and
parsed rows are included. The UI currently reports a generic save failure for
this case. Refer to [limits and recovery](contribute.md#limits).

## Tests

- `tests/lib/contribute/imports.test.ts`: CSV/Unicode, preview exclusions, FLEx
  variants/original retention, legacy questionnaires, positional links, locales.
- `tests/server/contribute-routes.test.ts`: authentication, CSRF, membership,
  review authority, validation, original preservation, conflicts and retry audit.
- `tests/components/contribute-screen.test.tsx`: stable tabs/drafts/search,
  readonly and keyboard behavior, save conflicts, logout, session recovery.
- `tests/server/contribute-postgres.test.ts`: opt-in real PostgreSQL adapter test
  with temporary tables; save/list/read, version checks, and audit writes.
- `tests/smoke/local-server.test.mjs`: production HTTP shell/health/error checks;
  these do not exercise the authenticated Contribute workflow end to end.

Commands and the dated verification record are in the [README](../README.md)
and [status page](status.md#verification-record).
