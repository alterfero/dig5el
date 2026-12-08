# Grammar generation

The teacher-facing **Generate** workspace is at `/generate/descriptions`.
It creates a grammar lesson or a grammar sketch from evidence saved in the
selected language space. The separate [Bayesian Inference](bayesian-inference.md)
page remains at `/generate`.

## Teacher workflow

1. Choose the language space.
2. Choose a **Grammar lesson** or **Grammar sketch**, then select a suggested
   topic or enter a question of your own. Lesson suggestions use the grammar
   seeds maintained by administrators; sketches retain v1's 18 standard topics.
3. Choose the readers' language. Lessons can address teenagers, adults or
   linguists; sketches address linguists.
4. Check the available evidence. Inferred grammatical parameters,
   questionnaire examples, reference documents and sentence pairs can each be
   included or excluded. Questionnaire analysis has a separate pseudo-gloss
   option. At least one usable source must be selected.
5. Start generation and follow its progress. The result contains explanations,
   translated examples and source references. Lessons also include a conclusion
   and sentence pairs for practice.
6. Read the draft carefully before using it in class. Download JSON, or download
   a lesson as an editable Word document. Explicit sharing adds the result to
   the language's shared library; generation alone does not publish it there.
7. Optional feedback records errors, coverage, clarity, usefulness, confidence
   and a comment about what to improve.

The reader-language choices match v1: English, Bislama, Chinese, French, German,
Indonesian, Japanese, Russian, Spanish, Swedish and Tahitian. These choices
control generated text; the interface itself supports English and French.

The **Your language resources** card uses v1's four rubrics: **Inferred GPs**,
**CQs**, **Documents** and **Pairs**. **Use pseudo-gloss** is nested under CQs.
For inferred parameters and questionnaire examples, the card distinguishes
computed evidence from evidence ready to use:

| Inference state | What the resources card shows |
| --- | --- |
| Not run | Not computed yet. |
| Running | Computing. |
| Computed, not accepted | The computed counts and “awaiting acceptance,” with a **Review and accept results** link. |
| Accepted and current | The available counts; the corresponding resource options can be selected. |
| Sources changed | The computed counts and “update needed,” with an **Update the inferences** link. |
| Failed or interrupted | Computation did not finish. |
| Accepted with no eligible evidence | No GPs above 80% confidence, or no questionnaire examples in the computation. |

A completed computation still needs explicit acceptance by a language
caretaker. This follows v1, which wrote its grammar-generation knowledge file
only after **Approve beliefs**. Opening Generate or refreshing its resource
card never accepts results automatically. A saved but unaccepted computation
remains visible in the card, while its source options stay disabled. After
acceptance, returning to the page or refreshing updates the available counts.

Generated material remains an **unverified draft**. Accepting Bayesian
inferences and sharing a generated lesson are separate actions. Sharing does
not assert that a language expert has checked the lesson. As in v1, corrections
to a lesson can be made in its downloaded Word document.

## Evidence and generation process

The baseline is DIG4EL v1 revision
`841fd31724a785ed59d3650f09b6ea964ac006ff`, principally
`pages/generate_grammar.py`, `libs/grammar_generation_agents.py`,
`libs/grammar_generation_utils.py`, and the sentence selector in
`libs/semantic_description_agents.py`.

| Stage | V1 process retained |
| --- | --- |
| Prepare | Combine the chosen topic with its saved grammar-seed guidance, when present. |
| Select grammatical parameters | Ask the model to choose relevant parameter names from accepted Bayesian results, then supply those parameters and their values. Priors can be used even when no questionnaire sentences exist. |
| Analyze questionnaires | Clean the saved pseudo-glosses and build an explanation with examples from the supplied sentences. This stage runs only when both questionnaires and pseudo-gloss analysis are selected. |
| Search documents | Use OpenAI file search to retrieve relevant passages, synthesize their contribution and retain cited filenames. Retrieval must complete successfully; no matches are distinguished from a failed search. |
| Select sentence pairs | Select relevant examples from the supplied source sentences, preserving their exact text. V1 requests 20–50 sentences, or the whole collection when fewer than 20 are available. |
| Compose | Combine the selected parameters, questionnaire contribution, document contribution and sentence pairs into the requested structured lesson or sketch. |
| Polish | An optional administrator-only pass adapts lesson explanations to the audience while preserving the examples. |
| Finalize | Add date, version and source references, and retain a trace of the contributions used. |

The generation instructions require grounding in the supplied materials,
explicit acknowledgement of contradictory sources, and translation of example
translations into the reader's language. Lesson instructions favor everyday
language for teenagers and adults. Sketch instructions provide a more detailed
description for linguists.

Source selection is independent: disabling one source does not disable the
others. If questionnaires are enabled but pseudo-gloss analysis is disabled,
questionnaires alone do not constitute usable evidence for generation.
Computation details expose the selected evidence and intermediate contributions
without placing them in the normal teaching-material view.

## V2 adaptations

- **Accounts and access:** the existing authenticated DIG4EL language-project
  permissions replace v1's Streamlit login and restricted guest mode. There is
  no new guest or authentication-bypass route. Members, including readers, and
  system administrators can generate and share their own outputs for an
  accessible language. This does not grant permission to edit the corpus or
  accept Bayesian inferences.
- **Questionnaires:** the existing v2 accepted-inference snapshot replaces the
  `cq_knowledge.json` file. Current source drafts must be saved, and inference
  results must be accepted, before they can become grammar-generation evidence.
- **Sentence pairs:** saved pair rows replace the per-sentence augmented JSON
  files. Descriptions, comments, concept-to-word links, literal translations and
  imported glosses are evidence when present. This does not add a separate
  automatic sentence-augmentation workflow; v1 also supported preparing pairs
  without LLM augmentation. The selector returns IDs assigned to the candidate
  sentences. The server validates those IDs and resolves them to the original
  saved sentences, preserving their wording, punctuation and translations.
  Unknown IDs fail with an explicit selection error; duplicate IDs are collapsed
  and selection is limited to 50 distinct reference sentences. There is no
  minimum: the model may return fewer relevant sentences or none. The trace
  records candidate, returned and selected counts.
- **Documents:** Contribute prepares saved reference-document originals in a
  persistent OpenAI vector store scoped to the language space. Generation
  reuses that index, following v1's reusable language-store workflow. Check
  per-document progress and retry failed indexing under **Contribute → Reference
  documents**. A stored original alone does not mean indexing has completed.
  This does not add a general document-search interface, local PDF/DOCX viewer
  or OCR service.
- **Outputs:** language-scoped database records replace the output files and
  `info.json` lookup. Generation and explicit sharing remain separate. A saved
  trace records the evidence used for that run rather than silently following
  later edits to source records. Unshared runs are private to their requester;
  shared outputs are visible to people who can access that language space.
  Shared viewers receive the final output, not the requester's computation
  trace. System-administrator storage exports include private runs and traces
  for backup and maintenance.

Only selected evidence is used for a generation run. Saving reference documents
starts upload to OpenAI for vectorization before a run; the prepared index is
then available for file search. Server configuration and credentials remain
server-only.

## Output compatibility

Both formats retain `title`, `introduction`, `sections`, `sources`, `date` and
`version`. Lesson sections use `example`; sketch sections use `examples`.
Examples retain `target_sentence`, `source_sentence` and `description`. Lessons
also retain `conclusion` and `translation_drills` (`target`/`source`). JSON is
available for either format and DOCX for lessons, matching v1.

Feedback uses the same scale as v1: errors from 0 to 9, and coverage, clarity,
usefulness and confidence from 1 to 9, with optional free-text comments.

## Understanding and recovering from errors

A failed generation shows **Stopped at**, **What happened**, and **What to do
next**, with the generation reference and the OpenAI request reference when
one was returned. Follow the suggested recovery step, then use **Try this draft
again** or **Change my choices**. Document failures link to Contribute; inference failures
link to Bayesian Inference; sentence-selection failures link to the sources.

Failures distinguish configuration/access problems, rate limits and quota,
model availability, interrupted or timed-out requests, incomplete or invalid
responses, invalid sentence selections, document readiness/search, oversized
inputs or outputs, missing relevant evidence, altered examples during polishing,
and storage failures. These categories describe what the application observed;
they do not infer a cause from the last progress label alone. Older attempts
without detailed diagnostics explicitly say that the reason was not recorded.

If a failure repeats, give an administrator the references shown in the error
panel. New failed runs retain the stage, bounded reason category, provider
request reference and HTTP status when available. The server logs a matching
`grammar.failed` event. Raw provider error bodies, credentials and corpus text
are excluded from these error diagnostics. If saving the failure itself fails,
the server logs `grammar.failure_persistence_failed` so an administrator can
investigate the storage problem.

Request errors identify whether loading, starting, sharing, feedback or a
download failed. They give operation-specific recovery instructions and a
request reference when available. A missing response cannot establish whether
a mutation completed: refresh the current state before starting another run or
repeating sharing or feedback. Generation shows **Your draft is ready** only
after its output has been saved successfully; the preceding stage is **Saving
your draft**.

## Storage and setup

Apply migrations through `0020_document_indexing.sql` with
`npm run db:migrate`. Grammar state, progress, outputs, feedback and an action
audit are stored in PostgreSQL. The development-only in-memory mode loses these
records on restart.

The source snapshot uses the same project advisory lock as contribution,
word-separator and inference writes. Provider requests run after the snapshot
transaction finishes, so they do not hold that database lock. Questionnaire
evidence is available only from an accepted inference result whose source
fingerprint still matches the saved questionnaires and word separators.

Progress survives browser navigation. A person can have one active generation
per language space. The worker refreshes its heartbeat every ten seconds; a
run with no heartbeat for 90 seconds is marked interrupted when next accessed
and can be retried. Completed outputs are retained unchanged. A person's
feedback for an output is updated when they submit the form again.

Generation, document indexing and vector-store administration share the same server-side key
configuration: the first nonempty value after trimming is used, checking
`OPENAI_API_KEY` before `OPEN_AI_KEY` (the legacy v1 fallback). An exported system
variable inherited by the server is sufficient; it does not need to be copied
into `.env.local`. Restart the server if it was launched without the variable.
Optional
`OPENAI_PROJECT_ID` and `OPENAI_ORGANIZATION_ID` scope requests to the intended
OpenAI account. Do not use browser-exposed environment variables for credentials.
`DIG4EL_GRAMMAR_MODEL` optionally selects another compatible model; the default
is `gpt-6-luna`, as in the v1 baseline. Restart the server after changing its
environment settings.

The engine rejects oversized evidence rather than silently truncating it:
combined non-document evidence is limited to 2 MiB, document input to 100 files
and 100 MiB, and each provider response to 4 MiB. The complete saved result and
trace are limited to 8 MiB. Select fewer sources or use a smaller collection
when a run exceeds these limits. Ordinary contribution upload/save limits still
apply before generation. The saved-source snapshot also has a 160 MiB JSON
limit, checked before loading the selected source types or calling the provider.

By default, a language's generation state accepts up to 200 runs and stops
accepting new runs once its stored state exceeds 32 MiB. These limits include
private and failed runs; existing work is never automatically discarded.
Operators can set `DIG4EL_GRAMMAR_MAX_RUNS` (1–10,000) and
`DIG4EL_GRAMMAR_MAX_STORAGE_MIB` (1–512). Invalid values use the defaults.
There is no teacher-facing history deletion control.

Administrator storage exports include `grammar.json`, `grammar-feedback.json`
and `grammar-audit.json` under each language. Language maintenance counts
grammar runs and does not classify a space containing grammar history as empty.
Deleting an entire language space removes its generation state. The existing
**Reset outputs** action resets Bayesian results and retains grammar history.

## Verification scope

The six extracted agent instruction strings and their source-file hashes were
checked against the v1 checkout at the revision above. The prompt bundle hash
also matches `data/grammar/manifest.json`.

On **2026-12-07**, the two grammar component test files passed all 34 tests.
They cover exact request settings and renewed CSRF proofs, source availability,
computed-but-unaccepted evidence, missing/running/stale/failed/empty inference
states, acceptance refresh without automatic approval, reader-language and
audience choices, generation progress, retry/edit flows,
explicit sharing, feedback, authenticated downloads, authorization failures,
language-switch races, draft-choice preservation while browsing the library,
search guidance, and safe lesson/sketch rendering. Scoped lint and
TypeScript checks also passed. Initial grammar-interface verification included
a passing production build, all three HTTP smoke tests, and inspection of the
creation interface at desktop and mobile sizes. Component tests use mocked
responses. That initial interface pass did not run paid or live OpenAI generation.

The subsequent error-diagnostics pass added coverage for every failure category,
safe request references, operation-specific recovery, session-expiry draft
preservation, candidate-ID selection and final-save failure. The full suite
passed 453 tests; the grammar PostgreSQL persistence test passed separately.
TypeScript, ESLint, the production build and three HTTP smoke tests passed.
An explicitly approved live replay of **Expressing anger.**, using the same
saved sources and Bislama reader language, completed successfully and remained
private. The trace records reuse of the language's document index, selection of
15 distinct reference sentences from 2,982 candidates, and saving before
completion. The original failure record contains only its last stage (sentence
selection), so it cannot establish which old check rejected that response.

The v1 comparison above describes workflow and data compatibility, not identical
model output. Generation is probabilistic and depends on the configured model,
the saved evidence and the selected options. This verification did not deploy
the application to production. See the
[status record](status.md#verification-record) for recorded checks.
