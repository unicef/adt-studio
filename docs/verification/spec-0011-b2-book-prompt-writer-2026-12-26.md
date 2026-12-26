# SPEC-0011 B2 — book prompt writer adapter: evidence and residuals (2026-12-26)

Local evidence for a bounded, dormant part of slice B of
[#1366](https://github.com/unicef/adt-studio/issues/1366). It follows the
[B1 evidence](spec-0011-b1-prompt-storage-primitives-2026-12-21.md) and is governed by
the same [SPEC-0011](../specs/SPEC-0011-prompt-persistence.md) contract.

**This is not the whole of B2 and completes no acceptance criterion.** It supplies
the external serialization the B1 primitives require for one kind of root only: a
book's `<book>/prompts`. The global override root, migration, readers and every
production caller remain outstanding (see [Residuals](#residuals)).

## What the unit adds

| File | Change |
|---|---|
| `packages/storage/src/book-prompt-writer.ts` | The adapter: `mutateBookPrompt`, `readBookPromptNamespace`, `listBookPromptVersions`, `BookPromptOutcomeUnknownError` |
| `packages/storage/package.json` | Subpath `@adt/storage/internal/book-prompt-writer`; not in the package index |
| `packages/llm/src/prompt-store-internal.ts`, `packages/llm/package.json` | Re-export only, subpath `@adt/llm/internal/prompt-store`; not in the package index |
| `packages/types/src/prompt-storage.ts` | Zod schemas `BookPromptRoot`, `BookPromptMutationKind`, `BookPromptMutation`, `BookPromptMutationEnvelope`, `BookPromptOutcomeUnknownCode` |
| `packages/storage/src/__tests__/book-prompt-writer.test.ts` | Real directories and real child processes |

`book-writer.ts` and `prompt-store.ts` are unchanged: the ownership proof, recovery
rules and publication algorithm are exactly those already merged. The adapter adds
no lock, lock file, wait protocol, recovery rule, cleanup, API, migration or caller.

## Contract

- **Root.** The caller names `bookDir`, the adapter-supplied `rootId` and a family.
  The root is always `<canonical book>/prompts` and the target is always
  `{ scope: "book", family }`. No root directory, scope or global target is accepted.
- **Admission.** A mutation is admitted by the existing `withBookWriter` or refused
  with `BOOK_BUSY`. Contention fails fast; nothing waits, queues or retries. A
  contender that loses the gate is therefore refused uncommitted with `BOOK_BUSY`,
  and one admitted after the winner gets `PROMPT_CONFLICT`. The caller maps both.
- **`prepare`.** A synchronous, trusted callback run inside the gate, so the caller
  can compute `boundInputsDigest` and `currentEffectiveContentSha256` from the files
  as they are under the serialization (B1 contract 3). A thenable is refused before
  the adapter writes anything and its rejection is marked handled. The result is
  copied to plain data, so no caller code runs after the final check, and its top
  level must be exactly `{ kind, input }` (`BookPromptMutationEnvelope`, strict): any
  other key is refused with `PROMPT_INVALID_INPUT`, not trimmed. `input` itself is
  still validated by the B1 primitive, so a missing revision stays
  `PROMPT_REVISION_REQUIRED`.
- **`prepare` is caller code holding the gate.** Whatever it does itself is its own
  side effect; the adapter neither prevents nor undoes it. In particular a `prepare`
  that calls `mutateBookPrompt` again publishes on its own account, and the outer
  call then gets `PROMPT_CONFLICT` because its loaded revision went stale. The
  outcome statements below therefore describe only the call's own single primitive
  invocation, never what `prepare` did.
- **Order.** `withBookWriter` → `captureCurrentBookWriter` → containment of
  `prompts`, recording its device and inode → `prepare` → the same device and inode,
  then containment again → `assertActive()` → exactly one B1 primitive. Admission to
  read-back is synchronous.
- **Joining an admission.** A call made where this book's writer is already held (an
  outer `withBookWriter` scope, a nested `prepare`) joins that admission; a call made
  while only a database pin holds the lease takes its own writer scope on the pinned
  lease. Each call is one publication. The lease is then released by the outer scope
  or the pin, so a release failure surfaces there and not as
  `BookPromptOutcomeUnknownError` from the joined call.
- **Outcomes.** The call's own primitive invocation published nothing when the call
  throws `BOOK_BUSY`, or `PROMPT_INVALID_INPUT` or another of B1's five pre-write
  codes. **Every `PROMPT_PATH_UNSAFE` is an unknown outcome**, including the ones the
  adapter raises before the primitive runs: the error carries no provenance, B1 raises
  the same code after its commit rename (its contract 4), and callers must not infer
  which it was. If the lease cannot be released after the primitive was invoked, the
  call throws `BookPromptOutcomeUnknownError` (`BOOK_PROMPT_OUTCOME_UNKNOWN`)
  carrying the primitive's result or error and the release failure. For both, and for
  every other error, the caller must re-read before reporting or retrying; none is
  returned as success. The lease evidence stays on disk.
- **Book path and missing `prompts`.** A book path that does not exist or is not a
  directory, and a missing `prompts`, are refused for reads and mutations
  (`PROMPT_INVALID_INPUT`). The adapter creates no directory.
- **Reads.** Take no admission, write nothing and clean nothing.

## Tests

`packages/storage/src/__tests__/book-prompt-writer.test.ts`, 32 tests. Child
processes import the built `dist/` adapter and are killed or paused with real
signals. **Build before running it**: `vitest run` alone after a source edit drives
the children against a stale `dist/` adapter while the in-process tests use the source.

| Area | What is asserted |
|---|---|
| Live owner (other process) | `BOOK_BUSY`; whole book tree including lease bytes unchanged; reads succeed; publishes after release |
| Paused owner (`SIGSTOP`) | `BOOK_BUSY`, tree unchanged; after `SIGCONT` the owner's own mutation publishes |
| Dead owner (`SIGKILL` in the gate) | Read leaves the stranded lease untouched; next mutation recovers, history intact |
| Unknown and EPERM owners | Foreign-host record; live PID 1 with no incarnation proof: `BOOK_BUSY` twice, evidence byte-identical, reads succeed |
| Stale revision and A→B→A | A second process's publications make the loaded revision conflict, with current state |
| Six processes, one revision | Exactly one `published`; the rest `BOOK_BUSY` or `PROMPT_CONFLICT`; generation +1, one new version |
| Killed during publication | Before and after the pointer rename, and before the first namespace rename: old or new selection, never partial; next mutation succeeds |
| Same process | `prepare` runs inside the gate; a second async context is refused; thenables, hostile `then`, non-data, unknown kinds, extra top-level keys, arrays and a missing `input` refused with no write and no unhandled rejection; a missing revision stays `PROMPT_REVISION_REQUIRED` |
| Successor token | Token replaced during `prepare`: refused before publication; successor lease bytes and store unchanged |
| Admission already held | Inside an outer `withBookWriter`: two publications and one conflict, lease bytes unchanged, released by the outer scope. `prepare` mutating the same family: the nested call publishes, the outer call conflicts, one new version. Database pin (`retainBookDatabase`): the mutation publishes on the pinned lease, lease bytes unchanged afterwards, the lock is removed only when the pin is released |
| Lease release failure | After a committed publication and after a primitive refusal: unknown outcome, never success; evidence retained; same process recovers later. Joined to an outer scope: the nested call returns its result and the outer scope's release throws `BOOK_BUSY` |
| `PROMPT_PATH_UNSAFE` after commit | A link placed below the namespace right after B1's pointer rename: the call throws plain `PROMPT_PATH_UNSAFE`; once the link is undone the re-read shows the new selection committed |
| Containment | Book path that is a regular file; missing `prompts`; `prompts` as link or file; link at `.prompt-store`; `prompts` replaced by a link during `prepare`; a byte-identical real directory swapped in during `prepare` (refused by device and inode, neither copy written); `prompts` removed during `prepare`; traversing families; caller-chosen root or scope. Nothing written outside |
| Stored name of `prompts` (human review fix) | A book holding only `Prompts`, on a real filesystem that ignores case: Save, read and list each throw `PROMPT_PATH_UNSAFE`, `prepare` is not invoked, the book still holds only an empty `Prompts`. Skipped explicitly (`ctx.skip()`) where `prompts` does not resolve |
| Canonical gate paths (human review fix) | The book named through a link to its parent folder: `prepare` receives `canonicalBookDir` and `promptsDir` without the link, and the save publishes |
| Dormancy | No production source under `apps/*/src` or `packages/*/src` imports either subpath |

Initialization, recovery and reaper predicates themselves are covered by the
existing `book-writer*.test.ts` suites, which this change does not alter.

## Local verification

macOS Darwin 25.6.0, Node v22.23.2, pnpm 10.32.1. Base
`9bb3796e8b80dfa4d3893a34c370e7701451b32f`. Two trees were tested:

1. **Original unit**, commit `f737a7c591c762fe1b92cf9f976f33c0ad997a4f`. Its checks
   ran on the base plus the then-uncommitted working tree that became that commit;
   the two independent reviews read that commit. Its `dist/` adapter had been built
   about three minutes before the last source edit, which changed comments and
   indentation only (compared by a reviewer, not rebuilt at the time).
2. **Review fixes**, committed as `f113e1488714cddc0643f04d6cc6ef52cd48be23`.
   The checks below ran on the source-equivalent correction tree. A fresh affected
   build was run at this exact commit before the default-parallelism control,
   ensuring child processes imported current `dist/` output.

| Command | Original unit (1) | Review fixes (2) |
|---|---|---|
| `pnpm exec tsc --build packages/types packages/llm packages/storage` | passed | passed |
| `pnpm exec vitest run packages/storage/src/__tests__/book-prompt-writer.test.ts` | 1 file, 23 tests passed | 1 file, 30 tests passed, four consecutive runs |
| `pnpm exec vitest run packages/storage packages/llm packages/types --maxWorkers=4` | 90 files, 1,523 passed, 16 skipped | 90 files, 1,530 passed, 16 skipped |
| `pnpm typecheck` | passed | passed |
| Temporary strict config over the adapter and its test file | passed; config removed | passed; config removed |
| `git diff --check` | passed | passed |

**Default parallelism is not green.** Initial unrestricted runs on tree 1 failed
13 and then 21 tests in other files, mostly five-second timeouts. A sequential
base/head control subsequently ran the identical command
`pnpm exec vitest run packages/storage packages/llm packages/types` on the same host,
with separate built worktrees and no concurrent test run initiated by this task:

- Base `9bb3796e8`: 89 files, 12 failed / 1,488 passed / 16 skipped; 70.09 seconds.
- Head `f113e1488`: 90 files, 15 failed / 1,515 passed / 16 skipped; 70.48 seconds.

All reported failures were five-second timeouts in existing files; the new 30-test
file passed. This demonstrates baseline instability but does not establish that
B2's child-process load adds no regression. Host load was not controlled globally.
The four-worker result above passes; no repository timeout or worker configuration
was changed. Hosted/full-suite and platform acceptance remain unclaimed.

`packages/storage/src/book-writer.ts` and `packages/llm/src/prompt-store.ts` are
byte-identical to the base in both trees (`git diff --quiet` against `9bb3796e8`).

Mutants, each applied to the adapter source and then restored:

| Mutant | Failing test |
|---|---|
| Remove `witness.assertActive()` | successor token |
| Replace the `prompts` link guard with a following `stat` | `prompts-link` containment |
| Disable the thenable refusal | asynchronous `prepare` |
| Remove the containment check after `prepare` | `prompts` replaced by a link during `prepare` |
| Return the committed result when release fails | both lease-release tests |
| Drop the device and inode comparison after `prepare` (review fix) | real directory swapped in by `prepare` |
| Parse the envelope with `.passthrough()` (review fix) | asynchronous `prepare` (extra top-level key) |
| Drop the book-path directory check (review fix) | book path that is a regular file |

Not run: `pnpm test` in full, `pnpm lint` (no Studio change), any Windows or Linux
host, any real book, any provider or network call.

### Human review fix (validation on source based on `97dde4f74`)

The [#1470 review](https://github.com/unicef/adt-studio/pull/1470) found that a
stored `Prompts` was accepted on a filesystem that ignores case: `fs.realpathSync`
keeps the spelling it is given, so the canonical-path comparison never failed.
`containedPromptsDir` now also requires `prompts` to be an entry of the book
directory's listing (`fs.readdirSync(canonicalBookDir).includes("prompts")`). The
`lstat`, `realpath` and device and inode checks are unchanged, and so are the
protocol, the exports and the callers (none).

Same host and toolchain as above (APFS, case-insensitive), vitest 4.1.9.
`pnpm exec tsc --build packages/types packages/llm packages/storage` ran before the
red run and again after restoring the mutant and applying the fix, before the green runs.

| Step | Result |
|---|---|
| Both new tests on the unfixed `97dde4f74` adapter | **Red**: 1 failed, 31 passed of 32. The `Prompts` test failed at its first assertion: the Save returned (`'no error'`) where `PROMPT_PATH_UNSAFE` was expected. The canonical-path test passed, as the review predicted |
| Mutant on the unfixed adapter: `prepare` given `root.bookDir` and `path.join(root.bookDir, "prompts")` | Canonical-path test **failed**: it received `…/outside/parent/book` and `…/outside/parent/book/prompts`. Mutant then restored |
| Focused file on the fixed adapter | 1 file, 32 passed, none skipped |
| `pnpm exec vitest run packages/storage packages/llm packages/types --maxWorkers=4` | 90 files, 1,532 passed, 16 skipped |
| `pnpm typecheck` | passed |
| `git diff --check` | passed |

Not rerun for this fix: the default-parallelism control, the temporary strict
config, the earlier mutants, `pnpm test` in full.

Limits of this fix:

- The `Prompts` test ran on case-insensitive APFS only. Its skip path (a filesystem
  that respects case, where the book is refused as missing with
  `PROMPT_INVALID_INPUT`) is read from the code and was not observed. NTFS,
  case-insensitive ext4 (`casefold`) and network filesystems are unexecuted.
- Only the stored name of `prompts` is compared. The spelling of the book directory
  and its ancestors is whatever `fs.realpathSync` returns for the caller's path,
  which on a filesystem that ignores case keeps the caller's case.
- Unicode normalization variants are not considered; `prompts` is ASCII.
- The listing is one more non-atomic check, with the same limit as the others
  against a process that ignores the book writer gate.

## Platform notes

- No test is skipped on macOS with its default case-insensitive APFS. The stored
  `Prompts` test skips itself on any filesystem that respects case (Linux by
  default, case-sensitive APFS). On Windows the paused-owner and PID 1 cases are
  declared with `it.skipIf` and report as skipped (no `SIGSTOP`; PID 1 is not a live
  process there). Windows and Linux are unexecuted, so that is read from the code,
  not observed.
- The 16 skipped tests in the package run belong to other suites.
- macOS and Windows record no process incarnation, so a reused PID stays busy
  rather than being recovered. Linux incarnation proof is exercised only by the
  existing book-writer suites.

## Residuals

- Global override root: serialization, copy recovery and Settings → Prompts.
- A missing `<book>/prompts`: C owns the read projection, D owns creation under the gate.
- A distinct `rootId` per activated root, legacy retention proof, migration and
  digest computation remain the caller's (C/D).
- `BOOK_BUSY` for contended losers must be mapped by D; the adapter does not wait.
- Unreferenced staging and version residue of an interrupted publication is never
  selected and is not cleaned.
- Containment and identity checks are link-free but not atomic against a process
  that ignores the book writer gate. The device and inode comparison detects a
  directory swapped in during `prepare` while the original still exists; an inode
  number reused after the original was deleted is not distinguished.
- `PROMPT_PATH_UNSAFE` carries no provenance. D must re-read on every one and must
  not treat any of them as "not saved".
- `prepare` is trusted. Its own side effects, nested mutations included, are outside
  the adapter's outcome statements; D must not nest unless it means two publications.
- A `Prompts` directory that differs from `prompts` only by case on a
  case-insensitive filesystem is refused with `PROMPT_PATH_UNSAFE`, by its stored
  name in the book directory's listing. This was not true at `97dde4f74`; see
  [Human review fix](#human-review-fix-validation-on-source-based-on-97dde4f74).
  Observed on APFS only.
- A lease release that fails after a refusal raised before the primitive ran
  surfaces as `BOOK_BUSY` with the refusal as its `cause`.
- A stage run in the same process that holds the book writer makes a book prompt
  save fail with `BOOK_BUSY`, whose default message speaks of another app. D owns
  the wording and the mapping for that case.
- Network and cross-host roots are uncertified.
- No API, Storyboard, client or activation. AC-6 and every other AC stay incomplete.

### Additional outcome/platform limits

D must not interpret `BOOK_BUSY` from an outer writer scope as proof that nested
prompt mutations did not commit. The adapter's outcome statements cover its own
single B1 invocation; trusted `prepare` code can have independent side effects.
Device/inode identity checks depend on filesystem support: zero, unstable or reused
inodes on Windows/FAT/network filesystems are not certified. The book directory's
own inode is not pinned across trusted `prepare`; the lease and canonical path are
rechecked. No protection against a caller deliberately moving the entire book is
claimed.
