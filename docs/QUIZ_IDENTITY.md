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
  Filtering happens after batching, so remaining groups do not shift. It creates
  fresh IDs for generated AI quizzes only in unprotected groups. Prior AI
  alternatives leave the active set on rerun but remain in version history;
  protected quizzes are never deduplicated. Identical or
  cached model output does not reuse a retired identity. Generate-one replacement
  must name the protected quiz IDs at that position and supply the current version.
- **Pending contract, not implemented:** the in-review
  [SPEC-0001 #1205 B6 amendment](specs/SPEC-0001-per-section-staleness.md#1205-b6-amendment)
  changes full-stage regeneration so that an AI quiz whose page group has matching
  accepted generation evidence is reused with its ID, option identities and content,
  with no model call and no new version when nothing else changes. Fresh IDs and
  retirement then apply only to a regenerated group's evidenced quiz; AI quizzes that
  are no group's evidenced quiz (Add Quiz results, legacy duplicates) keep their IDs,
  and Add Quiz writes no generation evidence. A retired
  identity is still never reused, including for identical or cached output, and
  Add Quiz → Replace still allocates a fresh ID. Until that amendment is approved
  and implemented, the rule above describes the actual behaviour.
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
run leaves that output available; a successful run with no eligible pages saves
the protected quizzes and drops prior AI quizzes. (Under the pending B6 amendment,
evidenced empty AI output with unchanged inputs is reused without a new version.) New CLI/DAG output is stamped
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
