# Using Contribute

Last checked: **2026-09-25**. See [current status](status.md) for unfinished
features and [technical reference](contribute-architecture.md) for storage/API
details. The English button labels below have French equivalents.

## Access and layout

Open `/contribute` after signing in to DIG4EL. Without a session, the page
redirects to `/login`. A system administrator creates language spaces under
`/admin`; administrators and project maintainers manage their membership.
Choose the language space at the top of Contribute before adding material.
Your choice is remembered across Contribute, Bayesian Inference, and People and
access, including after a reload. If that space is no longer accessible, the page
uses the first available space.

| Access | Read sources | Create/edit/save | Review examples or delete sources |
| --- | --- | --- | --- |
| Project reader | Yes | No | No |
| Project writer or maintainer | Yes | Yes | Only with caretaker capability |
| System administrator without project membership | All spaces | No | No |

The four tabs are **Questionnaires**, **Sentence pairs**, **Reference documents**,
and **PLAID**. Each has a source list and an editor in the same workspace.
Switching tabs preserves their selected source, list search/filter, and edits
for the lifetime of the page. Switching between visited language spaces also
keeps their drafts in memory. The last tab is remembered after a reload; drafts
and source selections are not. On a phone, all tabs remain visible and **Back to sources**
returns from the editor to its list. Arrow keys, Home, and End navigate the tabs.

## Add, edit, and save

1. Select a source tab and its add/start button. For file imports, choose the
   file, check the preview, and select **Add to workspace**.
2. Open **Source details** to set the title, author/contributor, origin/citation,
   and permitted use/attribution. These are descriptive fields; recording a
   restriction does not create an additional access-control rule.
3. Edit the examples or inspect the attached document.
4. Select **Save to language space** (or **Save changes** for an existing source).
   **Saved in DIG4EL** confirms the request succeeded.

Adding to the workspace creates an unsaved draft. Saving shares the source with
people who have access to that DIG4EL space, even when examples are incomplete
or unreviewed. There is no private saved-draft or publication-approval stage.
Each source is saved separately, including each file in a document batch.

Caretakers can use the trash icon on any source card in the left column to
remove it. Confirming **Delete source** permanently removes the saved source,
its examples, annotations, attachment and any local edits from this language’s
corpus. The source disappears
from every tab where it appears, including PLAID. Unsaved drafts are discarded
locally. Canceling or a failed request preserves your work; if another member
has changed the source, reload before trying again. Deletion keeps attribution
in the audit log but has no undo or restore action.

Saved originals remain attached to the source. Subsequent edits change DIG4EL's
working copy; they do not rewrite the imported file or send anything to PLAID.

## Word separators

After choosing a language space, open **Word separators** above the source tabs.
Select punctuation, add custom characters or sequences, and choose whether
spaces, tabs and line breaks split words. Use **Try a sentence** to preview the
words before saving. Apostrophes remain part of words unless selected. The
default is whitespace only; **Reset to spaces only** restores it.

Writers and maintainers can save these shared settings; readers can inspect
them and try the preview. Saving applies to every source in the selected
language space, including open drafts. If a sentence's words change, its
concept links and review status are cleared for reassociation. Unaffected
sentences keep their annotations, and sentence text and originals are retained.
New and imported sources use the selected language's settings.

## Questionnaires (DCQ)

Choose one of the six bundled DIG4EL v1 dialogues. Read its context and full
dialogue, then translate one utterance at a time. Original prompts remain in
English when the interface is switched to French. The target language comes
from the selected language space.

The **Words and meanings** board stacks the target-language sentence’s words
on the left and its meanings on the right. Drag between cards, or select a card
and click a card on the opposite side, to draw a colored connection. Keyboard
users can Tab to cards and activate them with Enter or Space. A selected card
stays active for more connections; activate it again or press Escape to release
it. Multiple words may express one meaning, and one word can express several
meanings. Repeated words are distinguished by position. Repeat a connection or
use its removable chip to disconnect it; **Undo last connection change** restores
the previous links. The progress bar counts meanings with connections, without
judging correctness or requiring every meaning to be linked. This same board is
available for sentence pairs. You can add meanings, notes, and a grammatical
description. Changing the target text clears its word connections and reopens
review. Other example edits also reopen review. Only a caretaker can mark a
complete example reviewed; that change must then be saved.

Meanings use the friendly concept descriptions from v1 (for example,
`Ref_speaker` appears as “A reference to the speaker.”). Unmapped concepts keep
their original names. Connections always retain the
original concept IDs. System administrators can search, edit, and add labels in
**Concept display names** at the bottom of **Admin**. Save each changed row;
reload Contribute to load the shared labels in any language space.

**Import a DCQ translation** accepts a v1 JSON recording whose `cq_uid` matches
a bundled questionnaire. It reads `data[utteranceId].translation`, `.comment`,
`interviewer`, and the pivot language. A nonempty `target language` must match
the language-space name, ignoring case. The full instrument and recording are
retained. Completed v1 Excel transcription templates are also supported. Pivot
and literal translations, notes, and resolvable `concept_words` connections
become editable content; imported examples remain unreviewed.

An unknown, ambiguous, duplicate, or malformed entry no longer prevents other
entries from importing. The first matching entry is kept for duplicate utterances.
Invalid or oversized fields and unusable annotations are skipped individually;
valid fields and matched word connections are retained. Excel imports also report
orphaned continuation rows and conflicting fields, keeping the first field value.
An **Imported with issues** report identifies the affected entries, worksheet rows,
fields, and unresolved words. The report persists with the saved source,
and skipped content remains available in the original recording
or attached workbook. The user can review the recovered draft before saving.
Unreadable files, unknown questionnaire UIDs, language mismatches, recordings with
no matching utterances, and files exceeding the size limits still stop the import.

## Sentence pairs

Use **Enter examples** to start a blank collection, or import:

| Format | Expected content |
| --- | --- |
| CSV | Header row with distinct column names; `source` and `target` are selected automatically. Comma, semicolon, and tab separators are detected, including a leading `sep=` declaration. Quoted separators, escaped quotes, and quoted multiline values are supported. Completely empty spreadsheet columns are ignored. |
| TSV | The same structure with tab separators. |
| JSON | A v1 array of objects with string `source` and `target` fields. Optional string `comments` and `description` become editable fields; other fields remain in the original. |

`source` means the reference translation/prompt; `target` means the language
being documented. CSV/TSV columns with those names are selected initially. The
downloadable CSV template contains the header `source,target`. Use UTF-8 files.

For example, this is a synthetic JSON shape, not language evidence:

```json
[
  {
    "source": "Reference sentence",
    "target": "Corresponding target-language sentence",
    "comments": "Contributor's note",
    "description": "Optional grammatical observation"
  }
]
```

The preview flags incomplete pairs and exact duplicates within the selected
file. Both are initially unchecked. You can include them explicitly, including
incomplete examples to finish later. Duplicate comparison trims surrounding
whitespace and normalizes Unicode; it remains case-sensitive. It does not
search existing sources or other imports. Each import creates a new collection.

## PLAID exports

DIG4EL and PLAID remain independent. No PLAID login, credentials, API endpoint,
project binding, or synchronization is involved.

1. In PLAID IGT, use a **FieldWorks (FLEx)** export preset and leave the lexicon
   out so the result is a standalone `.flextext` file. Include the baseline and
   sentence translations you need. This export is documented in the
   [PLAID IGT guide, section 13.2](https://larc-iu.github.io/plaid/igt-guide.html),
   checked on 2026-09-25.
2. In the matching DIG4EL language space, select **PLAID → Import a PLAID export**.
3. Choose the `.flextext` file. If it contains several sentence-translation
   languages, choose one for the reference text and inspect the preview.
4. Check the language labels and included examples, add to the workspace, then
   save explicitly.

The FLEx baseline becomes DIG4EL's target-language text; sentence-level `gls`
items become its reference translation. The importer uses phrase text when
present, otherwise joins word/punctuation items with spaces. Confirm the
resulting spacing in the preview. The language-space name is not automatically
matched to the export's language code. Files with multiple baseline tags now preview the first detected writing system.
Choose a different writing system in the preview if needed. Only that version is
used for editable text; other versions remain in the original file. Missing
words in the chosen version appear as `□`, and affected examples are initially
unchecked. They can be included explicitly for completion later. The preview
reports missing baseline text, missing words, missing translations, and the
number of examples excluded (including duplicates and manually unchecked rows).
Changing a writing-system or translation-language selection resets row selections.
The source retains an import report with selected tags, issues, and included and
excluded example numbers. Invalid XML and file-size/phrase-count limits still
block the import.

The original file, including its exported annotations, is retained. The editor
extracts sentence pairs, speaker attributes, and phrase notes. Word and morpheme
glosses appear as **Glossed text** in the import preview and sentence view. They
are saved with each sentence pair, including word/morpheme order, forms, and
all exported gloss languages, even when they differ from the selected free
translation. Missing glosses remain empty; an unglossed sentence has no gloss
panel. Glosses are read-only: edit them in PLAID, then import a new export.

Glosses survive saving and reloading.
They retain the original sentence text; if you edit the local sentence, the
panel identifies the original text the glosses describe. They are available as
structured evidence for future inference, but no inference runs now. Lexicon
links and other annotations remain in the original file, and imported glosses
do not imply DIG4EL review. DIG4EL can only retain what the export contains.

The same imported source appears in both **PLAID** and **Sentence pairs**.
Editing either view updates the same draft and saved record. Importing a file
again creates another source. ZIP/LIFT, PLAID IGT JSON archives, ELAN, and CLDF
are not supported by the PLAID importer in this version.

## Reference documents

Upload PDF, DOCX, or TXT files, up to 20 files per selection. Valid files remain
available when another file in the batch fails; errors are shown per file.
Check their titles before adding them, then attribution and permitted use in
each source's details before saving.

The original file is downloadable. TXT has a preview of its first 100,000
characters. Local PDF/DOCX rendering and OCR are not provided.

Saving a document also starts **vectorization**: its original is uploaded to
OpenAI, which prepares its contents for search during grammar generation.
Saving and vectorization are separate steps. **Saved in DIG4EL** confirms that
the original is stored; the document is ready for search only when its
vectorization status says so. Drafts have not been sent for vectorization.

The document list and selected document show processing status. Progress updates
automatically while you remain in the workspace. A failure keeps the saved
original and explains what to do next.

| Status | Meaning and next step |
| --- | --- |
| Save to start vectorization | This document is still a browser draft. Save it to store and prepare it. |
| Saved · not vectorized | The original is saved. Select **Start vectorization** to prepare an older document. |
| Queued for vectorization | Processing is waiting to start. |
| Uploading for vectorization… | The saved original is being uploaded to OpenAI. |
| Vectorizing… | OpenAI is preparing the document for search. |
| Vectorized · ready to search | Processing completed; grammar generation can search this document. |
| Vectorization failed | Read the explanation, then select **Retry vectorization** when the cause is resolved. |
| Vectorization unavailable | An administrator must configure or repair the server's OpenAI access. |
| Vectorization status unavailable | The latest status could not be loaded. Select **Refresh vectorization status**; this does not mean the document failed. |

Writers and maintainers can start or retry vectorization. Readers can follow
its progress. A missing server API key does not prevent saving the original.
You can leave the page during processing. With PostgreSQL configured, progress
is retained across navigation and reloads. If the server interrupts processing,
the document reports an interrupted attempt and offers a retry from its saved
original.

The prepared index belongs to the language space and is reused by grammar
generation. Editing attribution or other descriptive details does not require
uploading the same original again. This does not add a standalone document-search
interface or imply that the document's linguistic claims have been reviewed.

## Keep and recover work

- A failed save keeps the draft in the open page. Retry saving it.
- A version conflict keeps your draft. **Reload saved version** asks for
  confirmation before discarding those unsaved changes. No automatic merge is
  provided.
- If saving reports an expired session, leave the editor open, use **Sign in
  again** in the new tab, and retry the save. It obtains a fresh session token.
- Save before deliberately signing out. Explicit logout clears
  the contribution workspace. Refreshing or closing the page also loses unsaved
  work; browser navigation warnings are a reminder, not a recovery store.

There is no autosave, offline corpus cache, or persistent browser draft storage.
Only interface preferences are stored locally. A **Development storage** notice
means even saved work uses server memory and disappears on server restart;
configure PostgreSQL for persistent shared work.

## Limits

The UI rounds these binary limits to “MB.”

| Limit | Current value |
| --- | --- |
| CSV/TSV/JSON pairs, PLAID file, or reference document | 10 MiB per file |
| Legacy DCQ recording upload | 20 MiB per file |
| Examples per source / parsed FLEx file | 5,000 |
| Reference-document batch | 20 files |
| Entire save request | 20 MiB, including original, base64 attachment, and rows |
| Reference, target, notes, or description in one example | 10,000 characters each |

The full save limit can be reached before the upload limit because attachments
are encoded and parsed annotations are also retained. Large imports may preview
successfully but fail to save. Split the original into smaller files if needed.
There are currently no row deletion, history/rollback, or bulk-save controls.
Caretakers can delete whole sources as described above.
[Current status](status.md) tracks these limits explicitly.
