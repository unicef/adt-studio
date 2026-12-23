# SPEC-0011 B1 — prompt storage primitives: evidence and residuals (2026-12-21)

Local evidence for the bounded B1 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366).
The governing contract is the four SPEC-0011 documents merged by [#887](https://github.com/unicef/adt-studio/pull/887)
at `9a39d989eca1b9ecec023ddc4c0ddf58fe0161dc`, including
[the final technical clarification](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6465484149).
That review approved head `f6ac8f60be14557fad925f14d2f0d14b97562443`.
The original candidate composed the owned commits `40cd3ae02`, `d2c45aa7e`,
`4ee9530cb` and `38fab2817` on `develop` at `7f24a3e9`. The current same-PR
follow-up merges `develop` at `22e3f72a81b3e32245fddffb649b989671b11002`
additively; it changes only the family schema, regression tests and evidence/map.

## PR #1413 review follow-up (2026-12-23)

[Technical review 6471601109](https://github.com/unicef/adt-studio/pull/1413#pullrequestreview-6471601109)
requested support for shipped include partials and three regression tests. The
family schema now allows exactly one optional leading underscore while keeping
`__` reserved. AC-10 covers Save/read for all six named shipped partials and
refuses `_`, `__render_node` and `_render__node`.

Tested code head: `4361e1bfe7c295d11736ecd5869d7fabe6b43e65`, macOS Darwin 25.6.0,
Node v22.23.2. Later changes are documentation only.

| Check | Result |
|---|---|
| `pnpm exec tsc --build packages/types packages/llm` | passed |
| focused `prompt-store.test.ts` | 1 file, 26 tests passed |
| types/llm package suite | 62 files, 1,053 tests passed |
| `pnpm typecheck` | passed |
| strict source/test temporary-config typecheck | passed; temporary config removed |
| `git diff --check` | passed |
| Cycle-guard mutant: remove predecessor generation comparison | new test fails promptly at its six-read sentinel, without hanging |
| Selected-content mutant: remove digest comparison | same-length-corruption test fails |
| Exclusive-create mutant: change `wx` to `w` | forced existing-version UUID collision test fails |
| Family-name mutant: restore original no-leading-underscore regex | six-partial acceptance test fails |

Each mutation ran alone with a 20-second process timeout. All source was restored
in `finally` blocks and schemas rebuilt before the successful normal checks.
The cycle test caps selection-file reads, so losing the implementation guard
cannot hang the test runner. Collision coverage asserts the entire prior tree,
selected state and retained history stay unchanged.

The reviewer accepted the reasoned size exception for the coherent schema/store/test
unit in review 6471601109. That acceptance concerns review size and dormant scope;
the review is COMMENTED and explicitly requests a fix before approval. It is not
implementation approval. The added regressions remain with their owning unit.

The INDEX combines B1's in-progress/evidence clause with the approval-record clause
from [#1411](https://github.com/unicef/adt-studio/pull/1411), now merged in develop.
The additive integration at `22e3f72a81b3e32245fddffb649b989671b11002` retains all
merged #1411 specification clauses and the B1 evidence section; the only conflict
was the INDEX row. The store, schemas and tests are unchanged from `be467bc52`.
The reconciled worktree passed the 26 focused tests, affected TypeScript build,
root `pnpm typecheck` and diff check again. Other merged #1411 contract documents
match develop exactly; persistence differs only by B1's status and evidence note.
Dormant/B2/C/D limits below remain unchanged.

## Previous candidate validation (2026-12-22)

Tested head: `e369707321ed7c45a56fd3ecc6d3a3fc445e9fe6`, macOS (Darwin 25.6.0),
Node v22.23.2. Later documentation-only changes do not change the tested source.

| Command | Result |
|---|---|
| `pnpm exec tsc --build packages/types packages/llm` | passed |
| `pnpm exec vitest run --project packages packages/llm/src/__tests__/prompt-store.test.ts` | 1 file, 22 tests passed |
| `pnpm exec vitest run --project packages packages/types packages/llm` | 60 files, 1,015 tests passed |
| `pnpm typecheck` | passed |
| `pnpm exec tsc --project .b1-strict-check.json --noEmit` (temporary strict source/test config, removed after use) | passed |

The temporary config extends the repository TypeScript settings, includes only
`prompt-store.ts` and its test, and disables emit/composite/declarations. No new
platform, multi-process, production activation, full-build, full-suite, lint or
hosted-CI acceptance is claimed. The previous independent reviews below apply to
the historical code head; current-base independent review remains a publication gate.

This is partial, dormant implementation. B1 does not complete any acceptance
criterion or close #1366. Its write flags remain truthful caller preconditions,
not implemented serialization or legacy-retention proof. No global sequence
authority or shared cross-process writer fence is provided.

## Historical validation (2026-12-21)

**Status: implemented and executed locally on one platform.** The results below are for
code head `d2c45aa7e1e3127c55720d4fbbb2a2204e9f4697`, macOS (Darwin 25.6.0), Node v22.23.2. Nothing here is an acceptance
claim for any AC: B1 is inactive and several ACs need B2, C or D to be meaningful.

## Commands run and results

| Command | Result |
|---|---|
| `pnpm typecheck` (`tsc --build`) | passed |
| `pnpm exec vitest run --project packages packages/llm/src/__tests__/prompt-store.test.ts` | 1 file, 22 tests passed |
| `pnpm exec vitest run --project packages packages/types packages/llm` | 57 files, 945 tests passed again in independent re-review at d2c45aa7e |
| `tsc --noEmit` over `prompt-store.ts` and `prompt-store.test.ts` with a temporary tsconfig (deleted afterwards) | passed |

Not run: `pnpm build` beyond `tsc --build`, `pnpm lint`, the full `pnpm test`, any
Windows or Linux run, any multi-process test. Test files are excluded from
`tsc --build`, so the last row is the only type check of the test file and is not part
of CI. The symlink test is skipped on Windows.

At `40cd3ae02` itself, before the review fixes, the 14 tests then in the file and
`pnpm typecheck` passed. The "tests have never been run" finding of the review is
superseded by that run and by the table above.

## What B1 adds

| File | Content |
|---|---|
| `packages/types/src/prompt-storage.ts` | Zod schemas and inferred types, exported from the `@adt/types` index: target, candidate, exact model id, root identity, revision, version metadata, namespace marker, selection records and pointer, read state, shipped-base provenance, error codes, and the store's root, write-context, mutation-input and mutation-result shapes. |
| `packages/llm/src/prompt-store.ts` | Filesystem primitives: gate-free read, committed-history listing, Save / create-variant, Restore, Use default, unresolved snapshot publication. Only the error class and internal helpers are local types. |
| `packages/llm/src/__tests__/prompt-store.test.ts` | 26 tests on real temporary directories, tagged `AC-n:` where they map to one. Faults are injected through filesystem spies and a forced version UUID collision. |

The module is inactive: it is not exported from `packages/llm/src/index.ts`, nothing in
production imports it (checked by search over `packages/*/src` and `apps/*/src`), and no
API route, client, migration, gate or configuration changes.
`packages/storage/src/book-writer.ts` is untouched. No dependency was added. No archived
code from `737d3314..bb9e6420` or #644 was copied; the layout and code are new.

## Review fixes (independent review of `40cd3ae02`)

| Finding | Change | Regression test |
|---|---|---|
| M1. Save lost while reported as a no-op | `inheritedContentSha256?` is replaced by the required, nullable `currentEffectiveContentSha256`: the bytes in effect for the target as the adapter resolves them (legacy projection in the legacy state, inherited or shipped text after Use default). Omitting it is `PROMPT_INVALID_INPUT`. It is ignored while a version is selected. | "a Save is a no-op only against the current effective content…"; "after Use default, saving the inherited bytes is a no-op…" |
| M2. `create-variant` overwrote a variant | Allowed only for a global model target with no namespace. On an existing namespace it never publishes: identical selected bytes → `noop`, anything else → new code `PROMPT_VARIANT_EXISTS` with the current state. Book and global-generic targets → `PROMPT_INVALID_INPUT`. | "create-variant materializes only a missing global model target…" |
| M3. Shapes were interfaces; partial validation | Root, write context, the four mutation inputs and the result are strict Zod schemas in `@adt/types`. Each mutation parses its whole input before any filesystem access; unknown keys, non-array or oversized `entries` (cap 64) are `PROMPT_INVALID_INPUT`. `PromptNamespaceState` now rejects impossible combinations, and the store refuses (`PROMPT_STORE_CORRUPT`) to return a state the schema rejects. | "whole mutation inputs are validated…"; "PromptNamespaceState accepts only consistent combinations" |
| M4. Global target accepted any snapshot | A global snapshot must be exactly one entry whose candidate is the target's. A stored global record that says otherwise reads as corrupt. | "a global namespace holds one candidate…" |
| L5. `beforeCommit` hook in the exported contract | Removed. Tests spy on `fs.renameSync`. | the three fault-injection tests |
| L6. Leftover files broke or entered listing | `listPromptVersions` and Restore follow the `previousSelectionId` chain from the current record and open only versions a committed selection references. `versions/` is no longer enumerated. Orphans are neither listed nor restorable. | "…its orphan version is never current, listed or restorable"; "interrupted or stray files…" |
| L7. Uncertain outcomes | Documented as contract 4 in the module header, with the list of codes that guarantee "not committed". No distinct error code was added. | "an error after the commit has an unknown outcome…" |
| L8. `boundInputsDigest` trust boundary | Documented as contract 3 in the module header and on the schema fields. Not enforceable in B1. | none (documentation) |
| L9. Lower-cased model ids | Model ids are kept exact; the lower-case requirement and the `modelKey` field are gone. A global model namespace is `<family>__<sha256(exact model id)>`; the marker's exact target is compared on every read (`PROMPT_CANDIDATE_COLLISION`). | "model ids keep their exact identity…"; "a namespace whose marker names another identity…" |

Also from the review's test notes: the AC-2 "bundled directory untouched" assertion was
removed because the store was never given that path, so it proved nothing. Added:
Restore while unresolved, a record of the wrong kind for its scope, a pointer whose
generation is not its record's, symlinks at `current.json`, `namespace.json` and a
selection file, and a root that is a file or missing.

Deliberately unchanged: restoring the already selected version still publishes a new
generation and revision (required ABA semantics; now asserted).

Additional independent review outcomes: mutation inputs and the effective-content
no-op were fixed as above. The strict test-helper type errors are fixed and the
source/test file pass strict typechecking. Every mutation now requires
`legacyRetentionVerified: true`; false is rejected in the invalid-input regression.
This acknowledges D's obligation to retain legacy history before first managed
publication, and does not implement migration itself.

The first-namespace race remains `PROMPT_STORE_CORRUPT`: concurrent publication
violates B1's external-serialization precondition; B2 owns admission and race error
semantics. Book/global scope mismatch remains a candidate collision, which rejects
mixing two scopes in one root. The types index retains its existing export-star
convention. These are explicit dispositions, not completed B2 acceptance.

Review items not addressed: a store written in a newer format still reads as
`PROMPT_STORE_CORRUPT` rather than "unsupported format"; the "namespace appeared during
publication" branch has no test.

## Behavior covered by tests

| Tag | Test subject |
|---|---|
| AC-2 | First Save commits marker and selection together by directory rename; a fresh read returns the bytes; unrelated families stay legacy; no staging residue. |
| AC-5 | Missing revision → `PROMPT_REVISION_REQUIRED`; stale → `PROMPT_CONFLICT` carrying the current state; store tree unchanged. A legacy revision binds the caller's legacy-inputs digest and is invalidated by the first managed publication. Revisions bind the adapter-supplied root identity. |
| AC-6 (generation only) | Managed A→B→A yields generations 1, 3 and a different revision; the old A revision conflicts; Restore neither rewrites nor duplicates the version; a same-version Restore is again a new generation. |
| AC-7 | No-op only against the selected version or the supplied current effective content; required digest; create-variant rules above; a retry creates no duplicate. |
| AC-8 (publication only) | A failure of the first commit leaves only staging residue and a valid legacy revision. A failure of the pointer replacement leaves the old selection. A failure after either rename is committed on re-read and the retry is a no-op. Truncated or stray files do not affect reads, listing or later publications. Missing or corrupt marker, pointer, record or version bytes → `PROMPT_STORE_CORRUPT`, never legacy. |
| AC-9 | Use default (book `inherit`, global `shipped-default`) and Restore retain every version with its saved-model label and known/unknown shipped-base provenance. |
| AC-10 | Invalid families, candidates, revisions, content, version ids and roots are refused before any write. Model ids differing by case or punctuation get separate namespaces. A symlink at the store directory, namespace directory, `versions`, `selections`, pointer, marker, selection record or version file → `PROMPT_PATH_UNSAFE` with nothing written outside (skipped on Windows). |
| AC-14 (state only) | An unresolved family reads its immutable snapshot, with `legacy-snapshot` origin and unknown provenance, until Save or Restore resolves it. |

## Limitations of B1 itself

- **No concurrency safety.** A mutation re-reads the revision and then publishes. Only
  the caller's serialization separates the two. Mutations require
  `externallySerialized: true`; this is an acknowledgement, not a lock.
- **Legacy retention is acknowledged, not implemented.** The adapter must establish
  source-history retention before passing `legacyRetentionVerified: true`. D owns
  that migration proof; the flag is not proof by itself.
- **Root identity is supplied, not stored.** `rootId` enters every revision and is never
  written to the root or derived from its path. A byte copy presented under the same
  identity accepts the source's revisions (asserted by a test as the documented limit).
- **Both digests are trusted.** `boundInputsDigest` and `currentEffectiveContentSha256`
  cannot be checked by the store. A wrong `currentEffectiveContentSha256` in the legacy
  or Use-default state can still turn a real Save into a no-op.
- **`create-variant` on a legacy target trusts the adapter** that no legacy file exists
  for that variant; the store only knows that no namespace exists.
- **Errors after the commit are not distinguishable by code.** Callers must re-read on
  every error outside the five "not committed" codes (module header, contract 4).
- **Symlink checks are not atomic.** Each path component is checked with `lstat` before
  use. A link swapped in between the check and the write is not detected.
- **Failed publications leave residue**: `.staging-*` directories, `current.json.*.tmp`
  files and unreferenced version/selection files. They are never selected, listed or
  restorable. Nothing removes them (B2).
- **A damaged committed selection record breaks listing and Restore** for that namespace
  (`PROMPT_STORE_CORRUPT`), because history is the selection chain. Reads of the current
  selection are unaffected. Listing and Restore cost one file read per past selection.
- **Global model namespace names are hashes**, not readable; the model id is in
  `namespace.json`. Names reach 162 characters for a 96-character family.
- **Durability is `fsync` of files and directories on POSIX**; directory sync is skipped
  on Windows. No power-loss test exists.
- **Diff size**: over 1,700 lines for the branch including this document (store 575,
  schemas 345, tests 642), above the 1,000-line budget. The tests were kept whole
  rather than trimmed to fit.

## B2 obligations (process, concurrency, recovery)

1. Cross-process writer gate per root, covering Save, Restore, Use default and migration,
   reusing the ownership semantics of `packages/storage/src/book-writer.ts`.
2. One winner among concurrent mutations and among competing reclaimers; a former
   owner's cleanup must not remove a successor's lock (AC-6 proper).
3. Ownership evidence and the recovery table: proven-dead automatic recovery,
   refusal for live, paused and unverifiable-live owners, copy-only for unknown or
   foreign ownership, and the terminal refusal on platforms without incarnation proof.
4. Reads, startup, stage and CLI runs stay gate-free under a stranded lock (AC-8 proper).
5. Residue cleanup that proves a file is unreferenced by any retained selection first.
6. Independent-process tests: two writers on one root, crash between version and
   pointer, crash between staging and rename, interrupted recovery.
7. Decide whether the check-then-rename of a first namespace needs a stronger primitive
   once two processes can race it, and whether symlink checks need hardening.

## C/D integration obligations

- **C (#1367)** defines and computes `boundInputsDigest` (the captured legacy inputs
  while no namespace exists, the inherited effective content afterwards) and
  `currentEffectiveContentSha256`, both from files at mutation time and never from a
  client value. C also owns the legacy read projection, the one resolver across book,
  global and bundled roots, and captured provenance.
- **C/D** supply the exact canonical model id for a variant; the store neither
  normalizes nor lower-cases it, so two spellings are two candidates.
- **C/D** supply a distinct root identity for every activated root, including a
  recovered global copy and an imported or duplicated book, so a root switch
  invalidates loaded revisions.
- **D (#1368)** maps `PROMPT_REVISION_REQUIRED` → 428 and `PROMPT_CONFLICT` → 409,
  decides the mapping of `PROMPT_VARIANT_EXISTS`, treats every other mutation error as
  "outcome unknown, re-read", adds routes and clients together, runs migration
  (including the decision that a family is unresolved), records shipped-base identity
  from a trusted manifest, and owns the HTTP-level M6 regression for the legacy
  `.versions/<name>` symlink.
- **C/D consent equivalence** is not supplied by B1's unresolved snapshot. That
  snapshot retains candidate identities, newly assigned immutable version IDs
  and bytes; it does not retain the original consent's per-consumer/model source
  coverage or model/config snapshot. C/D must compare the original captured
  selected source and bytes for every consumer/model of the destructive operation
  under the same model/config snapshot. Only proved equivalent materialization
  may translate consent; missing coverage or changed sources, bytes or snapshot
  require fresh consent. A new B1 revision alone neither proves equivalence nor
  mandates reconfirmation. Managed Save/Restore/Use default, including A→B→A,
  still invalidates the old consent.
- The layout name `.prompt-store` and the namespace key (`<family>`, or
  `<family>__<sha256 of the exact model id>`, exported as `promptNamespaceKey`) are B1
  choices that C readers must agree with before any write is activated.

## Publication review notes

Independent Fable 5.1 and Opus 5.5 rechecks found no remaining concrete code blocker
at `d2c45aa7e`. The later #1413 review fixes are recorded above; historical review
does not approve those fixes. Human re-review remains required.

The reasoned review-size exception for this inactive, coherent schema/publication/test
unit was accepted in review 6471601109; essential regression tests are retained.
That size disposition does not waive code review or the separate activation gates.

D must add an atomic first-materialization primitive that retains legacy history
while selecting the winner or inherit. B1 only offers unresolved-snapshot then
restore/reset, which creates two generations and exposes a transient unresolved
state to gate-free readers. That sequence is not certified as D migration acceptance.
