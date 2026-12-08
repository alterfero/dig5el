# Grammar generation baseline

`v1-prompts.json` contains the six agent instruction strings extracted verbatim
from DIG4EL v1 at revision `841fd31724a785ed59d3650f09b6ea964ac006ff`:

- `libs/grammar_generation_agents.py`: parameter selection, questionnaire
  contribution, lesson composition, lesson review, and sketch composition.
- `libs/semantic_description_agents.py`: sentence selection.

`manifest.json` records hashes of both source files and the extracted prompt
bundle. Copyright (C) 2024 Sebastien CHRISTIAN, University of French Polynesia.
The original AGPL-3.0 license is retained in `inference/v1/LICENSE.txt`.

`server/grammar/engine.ts` adapts the v1 `pages/generate_grammar.py` process to
the saved v2 source model. It retains the v1 output schemas, selected evidence,
document retrieval failure rules, and ordered generation stages. The file-search
prompt is the v1 interpolated prompt. The model defaults to `gpt-6-luna`; a server
operator can override it with `DIG4EL_GRAMMAR_MODEL`.

The adapter adds input/output size limits, strict response validation, exact
selection checks, enforcement of unchanged examples during optional review, and
per-run document resources with cleanup and one-day expiry. It uses the saved
sentence-pair descriptions, glosses, concept links, and comments. It does not
silently generate missing sentence annotations. The source and target sentence
always come from the current saved rows, never an old imported payload.

The provider integration uses the official Responses API
([structured responses](https://developers.openai.com/api/reference/resources/responses/methods/create),
[file search](https://developers.openai.com/api/docs/guides/tools-file-search),
[vector-store expiry](https://developers.openai.com/api/reference/resources/vector_stores/methods/create),
[file expiry](https://developers.openai.com/api/reference/typescript/resources/files/methods/create)).
Tests use a mocked provider and do not send language data to an external service.
