# Quiz identity

A quiz owns a book-local `quizId`: `qz001`, `qz002`, …, `qz999`, `qz1000`, and
onward up to `qz9007199254740991` (JavaScript's maximum safe integer). Padding
has a minimum width of three digits; existing IDs never change. The ID names
its HTML page and its question/answer catalog keys, which also identify
translations and audio files. `quizIndex` is a compatibility position field;
it is normalized on save and never determines identity after allocation.

## Allocation and regeneration

All application quiz writes go through `saveQuizOutput` in
`packages/pipeline/src/quiz-ids.ts`. It reads every retained quiz version,
reserves explicit IDs and legacy positional IDs, allocates additions, and saves
a new version in one storage transaction. The reservation includes the current
version and versions newer than a restored version.

- Editing, deleting, or repositioning an existing quiz preserves its ID.
- Full-stage regeneration preserves manual and unknown-authorship quizzes with
  their exact IDs and skips batches with the same complete source-page set.
  Filtering happens after batching, so remaining groups do not shift. Protected
  quizzes are never deduplicated. Identical or cached model output does not reuse
  a retired identity. Generate-one replacement must name the protected quiz IDs at
  that position and supply the current version.
- Generation evidence ([SPEC-0001 #1205 B6](specs/SPEC-0001-per-section-staleness.md#1205-b6-amendment)):
  each successful ordinary publication writes, in the same transaction, one
  `quiz-generation-evidence` receipt per generated AI quiz, keyed by its `quizId`:
  the ordered page group as batched, a digest of the quiz's content (every field
  except `quizIndex`) and the group's recipe. On the next run, a group whose single
  valid receipt names a current `ai` quiz with unchanged content and an equal recipe
  is reused with its ID, option identities and content; no model call is made.
  Zero receipts, or several naming different quizzes, make the group ordinary work;
  `pageIds` alone never select a quiz. A regenerated group's evidenced quiz leaves
  the active set (it stays in history), and so does an obsolete evidenced quiz: an
  AI quiz whose single, content-matching receipt names a captured group that is no
  current batch. Every other AI quiz — Add Quiz results, legacy quizzes without a
  receipt, edited or ambiguously evidenced quizzes, an AI alternative beside a
  protected quiz (its group is still a batch) — is kept unchanged. Regenerated groups get fresh IDs. When every group is
  reused or protected, no quiz version is written. Add Quiz, Save, restore and Keep
  write no evidence.
- Inserting, removing or pruning an eligible page, or changing `pages_per_quiz` or
  the quiz section types, changes the groups. Former unedited quizzes whose captured
  group is no current batch retire to history, with no successor, while changed or
  new groups regenerate. A run whose only change is such a retirement (for example
  pruning a page of one-page groups, leaving the other groups unchanged) publishes
  once with no model call and writes no group receipt; if no group remains, it
  appends the empty receipt, as every no-group publication does. A retired ID is not made current again when its group returns: the
  former receipt certifies only a current quiz, so the group gets a fresh ID.
- If current quiz or option IDs do not resolve uniquely (duplicate or invalid IDs,
  for example from an external edit), an ordinary run is refused with the existing
  quiz identity error before any model call. Nothing is repaired, relabelled,
  retired or written; every quiz, version and receipt stays as stored. GET and PUT
  already refuse such sets.
- Order in a mixed publication: the current active order is kept, each retiring
  evidenced quiz is replaced in place by its group's new quiz, quizzes for groups
  without an evidenced quiz are appended, and the existing stable sort by
  `afterPageId` page order then applies, so a new quiz lands after the quizzes
  already anchored on its page.
- Restoring a version selects its existing quizzes and IDs. It does not allocate
  new entities or release IDs used by later versions.
- Removing quizzes, restoring a version, or rerunning extraction does not
  release IDs. Allocation continues past 999 without renumbering earlier IDs.
- Full generation and generate-one check remaining capacity before calling the
  model. Allocation rechecks inside the save transaction, including any IDs
  consumed while generation was in flight. Insufficient capacity reports the
  requested and remaining counts without a partial save. Counting uses
  subtraction to avoid overflowing the safe-integer bound.

Full quiz reruns keep prior quiz output until successful persistence. A failed
run leaves that output available. A run with no eligible pages generates nothing.
It keeps every current quiz except obsolete evidenced quizzes, which retire because
no group is a current batch.
Its publication writes one book-level empty-run receipt (the empty recipe and the
version that publication wrote). A later run with no eligible pages reuses it, with
no new version, while any quiz version is selected, including after an author Save
or a restore; an invalidated (absent) selection is published again. A legacy empty
or no-eligible-page set without that receipt is published once, with no model call. New CLI/DAG output is stamped
AI; this does not establish full CLI rerun preservation or complete SPEC-0010.

Ordinary upstream run preparation retains active quizzes. Explicit storage
invalidation retains quiz history and appends a
`null` invalidation version. Both storage and API current-row readers interpret
that selected version as absent output, without falling back to an older quiz
set. Repeated invalidation is idempotent. Other nodes retain their existing reset
behavior, including preservation of font configuration during extraction.

New IDs prevent regenerated quizzes from adopting an old quiz's translation or
manual recording, even when the run retains the Speech manifest. Regeneration
does not overwrite the old ID-derived audio files. Quiz history is not a full
pipeline snapshot: restoring a quiz version still invalidates downstream
catalogs and Speech under the existing restore contract.

The guarantee covers retained history and all subsequent application writes.
History already erased by older releases, external database edits, or replacing
a book with an older archive cannot be reconstructed by this change.

## API and read models

`GET /books/:label/quizzes` resolves legacy IDs in each quiz's original array
position without writing a backfill version. Clients should retain those IDs
when saving edits. PUT requires `baseVersion`, stamps changed/new quizzes manual on the server,
and accepts only canonical, unique IDs and rejects an
explicit retired ID unless its version has first been restored.
Alternate spellings such as `qz0001`, exponent notation, whitespace, and unsafe
integers are rejected. Existing three-digit IDs and filenames remain valid.

The response includes `historyVersion`, the selected version even when it is an
invalidation marker. In that case `quizzes` and the active `version` remain
`null`. Studio uses `historyVersion` to keep the picker available, labels null
versions as **Invalidated**, and lets the user restore retained output. A book
without quiz history has all three fields set to `null` and no picker. Restoring
an invalidation marker makes active output absent again.

For older clients that omit IDs, unchanged quizzes are matched against the
current set by their complete content and provenance. Unambiguous retries,
deletions, reorders, and appends preserve identity. Ambiguous edits or identical
candidate quizzes return HTTP 400 and instruct the caller to reload and include
IDs. Edits during active quiz generation return HTTP 409; generate-one checks
again after its model call before saving.

The version picker requests `resolveQuizIds=true` together with `includeData=true`
from the history endpoint, so legacy and stamped versions compare using the
same identity. The default debug response remains the exact stored JSON.
Studio consumes resolved IDs from the API; Storyboard URL parsing stays in
Studio rather than importing runtime quiz helpers from shared packages.

Catalog generation, preview, and packaging validate complete quiz arrays,
including duplicate IDs and collisions between explicit and legacy positional
IDs. Packaging validates before removing an existing export and separately
checks that each quiz's destination stays in the export directory. This protects
books imported directly from storage as well as API-created content.

## Regression coverage

`apps/api/src/routes/quiz-identity-regressions.test.ts` exercises real routes,
SQLite, stage reset, quiz generation, catalogs, preview, packaging, and Speech
file writing. Remote model responses and synthesized audio bytes are stubbed;
capacity-failure tests inject the guard's error to exercise preflight handling
without allocating trillions of records. Boundary arithmetic is tested directly
in the types package. Coverage includes rollback, full regeneration beyond 999,
concurrent allocation, legacy replacement, retries, corrupt imports, export
containment, comparison normalization, and preservation of manual recording
bytes across web, WebPub, and EPUB output. Storage tests additionally cover
invalidation transaction rollback and both current-row readers. A Studio
component test exercises the real quiz view and version picker through restore,
restore failure, and selection of an invalidation version.

`apps/api/src/routes/quiz-generation-reuse.test.ts` and
`packages/pipeline/src/__tests__/quiz-generation-evidence.test.ts` cover B6 reuse;
see the [verification note](verification/spec-0001-b6-quiz-reuse-2026-12-30.md).
