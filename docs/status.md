# Current implementation status

Last reviewed: **2026-12-07**. This describes the code and local verification in
this workspace, not a production release or deployment certification.

The active product decision is
[ADR 0002: independent projects and file imports](adr/0002-independent-projects-and-file-import.md).
DIG4EL owns its language spaces, corpus copies, permissions, and local review.
PLAID is an optional source of exported files. A direct connection is outside
the current scope and is not a prerequisite for further Contribute work.

## Available now

| Area | Implemented behavior |
| --- | --- |
| Application | Next.js/React application; responsive landing page, authenticated workspace, administration, and Contribute. |
| Accounts | Administrator-issued setup/recovery codes, password sign-in, opaque sessions, CSRF and origin checks, audited account management and account deletion. No public self-registration or recovery-email service. |
| Language spaces | Local project membership (`reader`, `writer`, `maintainer`), separate caretaker capability, and separate system-administrator capability. WALS/Grambank catalogue search plus persisted custom languages. |
| Contribute navigation | Four persistent tabs, per-tab source search/filter and selection, inline editors, desktop expansion, mobile back-to-list, keyboard tab navigation. |
| Questionnaires | Six original v1 instruments, dialogue context and prompts, translation, notes/descriptions, positional word-to-meaning links, caretaker review, legacy recording import. |
| Sentence pairs | Manual collections, CSV/TSV column mapping, v1 JSON import, row preview with incomplete/duplicate selection, subsequent editing. |
| Reference documents | PDF/DOCX/TXT originals, per-file batch feedback, original download, limited TXT preview, automatic vectorization after saving, visible per-document status and retry, and a reusable project index for generation. Requires an OpenAI key and migration 0020 for indexing. |
| PLAID import | Standalone `.flextext` import with translation-language choice, preview, original retention, and one shared source visible in the PLAID and Sentence pairs tabs. |
| Saving | Explicit PostgreSQL source saves, project authorization, optimistic version conflicts, save audit metadata, immutable imported originals. |
| Draft recovery | Page-memory drafts, downloaded source-copy JSON and restore, conflict recovery, session-expiry recovery while the page stays open. |
| Interface languages | English and French; questionnaire content and corpus text are not automatically translated. |
| Grammar generation | Teacher-facing `/generate/descriptions` workspace with v1 lesson/sketch choices, independent evidence selection, sentence selection by candidate ID, model generation stages, explicit sharing, JSON/lesson DOCX exports and feedback. Failed runs show the recorded stage, reason, recovery instructions and support references. Requires an OpenAI key and migrations through 0020 for document indexing. See the [Grammar generation guide](grammar-generation.md) for source adapters and limits. |
| Operations | Local PostgreSQL setup, migrations through 0020, administrator bootstrap, structured redacted logs, liveness/readiness endpoints, build and test scripts. |
| Admin console | V1 storage browsing and ZIP exports, language maintenance, optional OpenAI vector-store management, grammar seeds, and extended account management. See the [Administration guide](administration.md) for native v2 behavior and backup limits. |

## Not implemented or intentionally outside scope

| Capability | Current status |
| --- | --- |
| Direct PLAID API access, sign-in/linking, project binding, synchronization | Outside current product scope. Gateway/configuration scaffolding remains inactive; runtime validation rejects enabling PLAID auth. |
| Bayesian inference | Implemented on the Bayesian Inference page: v1 DCQ observations, WALS/Grambank priors, frontier discovery, loopy propagation, freshness tracking and caretaker-only computation/correction/acceptance. Requires migration 0012 and the Python runtime. See [inference guide](bayesian-inference.md). |
| AI sentence augmentation | Unavailable. |
| Standalone document search, local PDF/DOCX rendering/extraction, OCR | Unavailable. Reference documents are vectorized in a reusable project OpenAI vector store for grammar generation; this does not add a document-search or rendering interface. |
| Durable unsaved drafts, autosave, offline mode | Unavailable. Save or download before leaving. Browser storage retains UI preferences only. |
| Revision history, rollback, row deletion, bulk saving | No dedicated product controls or endpoints. Caretakers can delete whole sources. The audit stores actor/version/time, not old source snapshots. |
| Cross-file duplicate detection, merge/reimport into an existing source | Unavailable. Each import/restore creates a new source; duplicate preview is within-file only. |
| Full PLAID annotation editor, lexicon/media import, edited FLEx export | Unavailable. Original exported annotations are retained; editable content is a limited sentence-level projection. |
| Import formats beyond those in the guide | Not supported, including PLAID ZIP archives, LIFT, ELAN, and CLDF. |
| Public registration, SMTP activation/recovery | Not used. `/recover` explains the administrator-assisted process; `/verify-email` redirects to login. |
| Production deployment and operational backup/restore | Instructions exist; neither was performed or verified for this change. |

## Known limits and follow-up work

- Source visibility is project-wide on save. There is no private saved-draft
  state. System administrators can read all spaces but need explicit project
  write access/caretaker capability for editing/review.
- Saved sources require migration 0009. The readiness endpoint currently checks
  auth/administration tables but not contribution storage.
- Individual uploads and saves have [size and row limits](contribute.md#limits).
  Original/parsed/base64 content can make a valid upload exceed the save limit;
  the UI does not yet report that specific save-size cause.
- Source lists are unpaginated. Large-corpus performance has not been validated.
- Multiple FLEx baseline languages are rejected, and baseline code matching to
  the selected DIG4EL language space remains a manual preview check.
- Legacy questionnaire word/concept annotations and FLEx morpheme/lexicon data
  are preserved in originals but not converted into editable word links.
- Closing an import panel can discard its preview. Opening a different source
  can reset the selected example; stable tabs do not imply durable state across
  page reloads or logout.
- Compatibility was checked against the documented PLAID format with synthetic
  fixtures. A representative export from the user's deployed PLAID instance
  still needs an acceptance pass before claiming complete export coverage.

These are recorded follow-ups, not a commitment to add direct PLAID integration
or a scheduled implementation plan.

## Verification record

Error guidance and generation diagnostics were updated on **2026-12-07**:

- English and French error copy across accounts/access, Contribute, document
  indexing, inference, and administration gives recovery instructions. Ambiguous
  save/delete responses no longer claim that the mutation definitely failed or
  that server data is unchanged. Document selections above 20 files report the
  batch limit separately from per-file size and example limits.
- Generation records bounded failure categories, the failed stage, provider
  request references and HTTP status when available. The interface distinguishes
  these from older attempts that did not record a detailed reason. Completion
  is reported only after successful output persistence.
- Sentence selection uses validated candidate IDs and resolves the original
  text on the server. This removes reliance on the model reproducing sentences
  exactly. Inspecting the earlier failed attempt identified sentence selection
  as its last recorded stage; its record did not retain enough detail to establish
  the exact historical cause.
- The focused non-grammar UI/import regression checks passed 148 tests across
  15 files, including English/French document-batch limit and recovery coverage.
  These component checks use mocked responses.
- The full Vitest run passed 453 tests across 53 files, with 11 database-dependent
  tests skipped; the grammar PostgreSQL test passed separately in isolated test
  storage. TypeScript, ESLint, the production build and all three HTTP smoke
  tests passed. A final review added three regressions for local index-storage
  errors and safe failure-persistence errors; all 25 focused route/runner/index
  route tests passed, followed by a passing targeted storage-error copy check.
- With explicit approval, the failed **Expressing anger.** lesson was replayed
  through OpenAI with the same saved-source choices, Tahitian language space,
  adult audience and Bislama explanations. The replay completed and was saved
  as a private draft. Its trace confirms persistent document-index reuse and
  15 selected reference sentences from 2,982 candidates. A valid selection of
  15 would have failed the former minimum-of-20 check. The recorded final stages
  are composing, saving, then complete. This verifies the corrected path; the
  old attempt's exact cause remains unavailable because it was not recorded.

Reference-document vectorization was verified on **2026-12-07**:

- TypeScript, ESLint, production build, three HTTP smoke tests and whitespace
  checks passed. The full Vitest run passed 413 tests across 52 files; 11 tests
  across nine database-dependent files were skipped without `DATABASE_URL`.
- Focused contribution, grammar, maintenance and document-index PostgreSQL
  tests passed separately using isolated test storage. The indexing test covers
  concurrent application instances, persisted progress, expired worker leases,
  retry after restart, and cleanup surviving source deletion.
- Migration 0020 was applied to the local development database.
- Authenticated browser verification indexed the saved Tryon and Vernaudon
  Tahitian PDFs through OpenAI. Both reached **Vectorized · ready to search**,
  and the sidebar displayed **2 of 2 ready to search**. This initial indexing
  pass did not run live grammar generation; the later approved replay above
  verified live index reuse. Retrieval isolation is covered by service and
  route tests.

The following is the earlier Contribute verification record, retained for context.

Completed on **2026-09-25**, after the Contribute implementation:

| Check | Result and scope |
| --- | --- |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm test` | 23 test files / 124 tests passed; one PostgreSQL test file/test skipped without `DATABASE_URL`. |
| Explicit PostgreSQL contribution test | Passed separately against local PostgreSQL with isolated temporary tables; no real user/project/source records changed by the test. |
| `npm run db:migrate` | Migrations through 0009 applied to the configured local database. This does not imply other databases are migrated. |
| `npm run test:smoke` | Production build and all three HTTP smoke tests passed. |
| Browser inspection | Desktop (1440×1000) and phone (390×844), stable draft/tab navigation, synthetic `.flextext` preview, translation-language selection and incomplete rows. Used a temporary synthetic preview route that was removed before the final production build. |
| `git diff --check` | Passed. |
| Documentation audit | Local Markdown links and anchors resolve; commands, formats, permissions, and limits checked against the implementation. |

The browser inspection used synthetic content; the HTTP smoke tests cover the
public shell and API boundary. Together with component/route/database tests,
they provide local implementation evidence, not a full authenticated browser
acceptance test against real corpus data or a deployed service.

For reproducible commands see [local development](../README.md#local-development).
When changing behavior, update this status record, the [usage guide](contribute.md),
and the [technical reference](contribute-architecture.md). Keep historical ADRs
labeled as such; do not treat their deferred requirements as current blockers.
