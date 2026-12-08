# Bayesian Inference

The Bayesian Inference page (currently at `/generate`) selects an accessible language space and runs the Bayesian
stage from DIG4EL v1. Only a **caretaker of that language** can start or rerun
computation, correct parameter values, or accept results. Writers, readers and
system administrators without that caretaker assignment can only view results.
These checks are enforced in the API as well as the interface.

The separate teacher-facing [Generate page](grammar-generation.md) at
`/generate/descriptions` creates lessons and grammar sketches from selected
saved evidence. Accepted Bayesian results are one of its optional sources.

## Evidence and review

Only **saved DCQs** enter this process. Sentence pairs, PLAID glosses and reference
documents do not supply Bayesian observations. Save contribution drafts first.
The adapter combines the bundled canonical questionnaire graphs with current
translations and positional concept links, using the language's word separators.
Original imported recordings are never used instead of the current editable rows.
Review flags do not filter evidence, matching v1. Untranslated rows and rows whose
reference no longer matches the canonical prompt do not yield observations.
As in v1, the observers resolve a repeated canonical pivot sentence to its last
matching entry; saved sources are processed in update-time/id order.

The page shows real progress through knowledge retrieval, automated observations,
statistical priors, frontier discovery, observation update, known-value injection
and loopy belief propagation. A running job survives browser navigation and refresh.

The editable results table shows parameter, origin, winning value and confidence.
By default it displays rounded confidence greater than 80%, as in v1; **Show all
parameters** exposes the rest for review and correction. Confidence is based on
normalized entropy. Observation examples and complete belief histories are in
the computation details.

Changing a value immediately saves a caretaker correction. It becomes hard known
evidence and overrides both DCQ observations and a conflicting WALS/Grambank value
in subsequent runs. **Recompute?** reruns discovery and propagation using all saved
corrections. Inferred winners are never promoted to known evidence automatically.
Corrections remain saved after failures and when new DCQs are added.

**Accept results** is explicit and separate from computation. A caretaker may
accept the edited table without recomputing; the page then continues to flag
unpropagated corrections, and the computation remains out of date. Recomputing or
editing an accepted table clears its acceptance. The accepted export is v1's
`cq_knowledge.json` shape (`sentences` and `grammar_priors`), with the same strict
unrounded confidence >80% inclusion rule. Unaccepted results have no accepted
export. Previous acceptance snapshots remain in the audit history.

## Fidelity to v1

The baseline is `pages/infer_from_knowledge_and_cqs.py` at v1 revision
`dda53cc1de7f9a48a77376872158057ee3a0c0dc`. Six numerical/observer modules are copied
byte for byte in `inference/v1/libs/`; three helper modules contain verbatim
function extracts to avoid importing the unrelated Streamlit/LLM application.
Source hashes, the compressed runtime-data hash and the license are bundled.

The orchestration preserves:

- The ten active observers and their canonical/noncanonical settings.
- Empirical priors from all WALS/Grambank languages, without family filtering.
- All four conditional-probability tables, including cross-dataset edges.
- Frontier probability 0.8, belief threshold 0.8, depth 5, score threshold 0.85,
  top 300 values, displayed strong seeds at 0.9, v1's negative-name exclusion and
  topic-based parameter selection.
- The log-space multinomial observation update, influence 0.9, autolocking above
  0.9 and the observed-parameter weights.
- Locked dataset knowledge, with caretaker corrections applied last.
- Three rounds of three random message-passing iterations, damping 0.5. Beliefs
  are restored between rounds and message inboxes retained, exactly as v1 does.
  The final round supplies results; the rounds are not averaged.

V2 additions are the editor-to-v1 positional adapter, correction-based discovery
seeds, a persisted random seed, isolated execution, versioning and caretaker
review. Correction seeds explicitly clear all sibling values using their real
parameter mapping, including WALS numerical value IDs. No other v1 numerical
routine is modified. The original v1 algorithm's numerical behavior and observer
coverage are intentionally retained.

To rebuild the vendor bundle from the original checkout:

```sh
python3 scripts/vendor-v1-inference.py /path/to/dig4el-v1
```

## Freshness, persistence and concurrency

Migration `0012_bayesian_inference.sql` adds a shared state row per language and an
audit of starts, corrections, completions, failures and acceptances. Computation
does not write to the source corpus. PostgreSQL transactions take the same
project advisory lock used by DCQ and separator saves, so the input snapshot and
acceptance cannot race those writes. Optimistic versions reject stale actions
from another browser or caretaker, and only one run per language is allowed.

The freshness fingerprint includes all saved DCQ IDs/revisions, separator settings,
language, canonical-instrument digest and engine/data version. Changes to other
source types do not invalidate a run. Unsaved browser drafts are not shared data.
The page checks freshness on load, window focus and periodic refresh. If data
changes during a run, its output remains inspectable but stale and cannot be
accepted until recomputed. Pending caretaker corrections also make processing
out of date until propagated.

The runtime runs one Python worker at a time per Node process to bound graph
memory use. Next's `after()` keeps the job outside the initiating response; the
page polls persisted progress. Workers have a 15-minute timeout and a 10-second
heartbeat. A run without a heartbeat for 90 seconds is marked interrupted on
the next access. A caretaker can retry; it is not silently restarted. This is
intended for the existing long-lived Node/Railway deployment, not short-lived
serverless functions. Multiple Node replicas each have their own worker slot.

The worker receives evidence through stdin and returns JSON-lines events through
stdout. Temporary extracted typological assets are removed on normal process exit.
Legacy diagnostic prints and child stderr are not written to application logs.
Failed runs return a generic error without exposing corpus text. The local-only
in-memory persistence mode loses state at server restart and is labelled in the UI.

## Setup and verification

Python 3.10 or later and the pinned v1 numerical dependencies are required:

```sh
python3 -m venv .venv-inference
.venv-inference/bin/python -m pip install -r inference/requirements.txt
npm run db:migrate
DIG4EL_INFERENCE_PYTHON=.venv-inference/bin/python npm run dev
```

Set `DIG4EL_INFERENCE_PYTHON=.venv-inference/bin/python` in `.env.local` (as in
`.env.example`) to retain that selection. If unset, the server uses `python3`
from PATH. The supplied Dockerfile
installs both Node and the Python runtime for Railway. Apply all migrations
through **0019** as the release/pre-deploy command on an existing deployment.
Inference itself uses migration 0012; current administration and grammar
generation also require the later schema.

```sh
npm run typecheck
npm run lint
npm test
npm run test:inference
node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/server/inference-postgres.test.ts
npm run test:smoke
node --env-file=.env.local tests/inference/http-flow.mjs
```

The Python tests check source hashes, an independently calculated observation
posterior, frontier thresholds, and a real canonical DCQ through discovery and
all nine propagation iterations, including a conflicting caretaker correction.
The PostgreSQL adapter test uses temporary tables without changing saved projects.
The HTTP test uses the production build, a disposable schema, fixture accounts
and the real Python subprocess to verify correction/recomputation/acceptance
across all three runtimes. It removes its schema and local server on completion.
