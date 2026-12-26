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
| `packages/types/src/prompt-storage.ts` | Zod schemas `BookPromptRoot`, `BookPromptMutationKind`, `BookPromptMutation`, `BookPromptOutcomeUnknownCode` |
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
- **`prepare`.** A synchronous callback run inside the gate, so the caller can
  compute `boundInputsDigest` and `currentEffectiveContentSha256` from the files as
  they are under the serialization (B1 contract 3). A thenable is refused before any
  write and its rejection is marked handled. The result is copied to plain data, so
  no caller code runs after the final check.
- **Order.** `withBookWriter` → `captureCurrentBookWriter` → containment of
  `prompts` → `prepare` → containment again → `assertActive()` → exactly one B1
  primitive. Admission to read-back is synchronous.
- **Outcomes.** Nothing was published when the call throws `BOOK_BUSY`, a refusal
  raised by the adapter, or one of B1's five pre-write codes. If the lease cannot be
  released after the primitive was invoked, the call throws
  `BookPromptOutcomeUnknownError` (`BOOK_PROMPT_OUTCOME_UNKNOWN`) carrying the
  primitive's result or error and the release failure. It is never returned as
  success; the caller must re-read. The lease evidence stays on disk.
- **Missing `prompts`.** Refused for reads and mutations (`PROMPT_INVALID_INPUT`).
  The adapter creates no directory.
- **Reads.** Take no admission, write nothing and clean nothing.

## Tests

`packages/storage/src/__tests__/book-prompt-writer.test.ts`, 23 tests. Child
processes import the built `dist/` adapter and are killed or paused with real signals.

| Area | What is asserted |
|---|---|
| Live owner (other process) | `BOOK_BUSY`; whole book tree including lease bytes unchanged; reads succeed; publishes after release |
| Paused owner (`SIGSTOP`) | `BOOK_BUSY`, tree unchanged; after `SIGCONT` the owner's own mutation publishes |
| Dead owner (`SIGKILL` in the gate) | Read leaves the stranded lease untouched; next mutation recovers, history intact |
| Unknown and EPERM owners | Foreign-host record; live PID 1 with no incarnation proof: `BOOK_BUSY` twice, evidence byte-identical, reads succeed |
| Stale revision and A→B→A | A second process's publications make the loaded revision conflict, with current state |
| Six processes, one revision | Exactly one `published`; the rest `BOOK_BUSY` or `PROMPT_CONFLICT`; generation +1, one new version |
| Killed during publication | Before and after the pointer rename, and before the first namespace rename: old or new selection, never partial; next mutation succeeds |
| Same process | `prepare` runs inside the gate; a second async context is refused; thenables, hostile `then`, non-data and unknown kinds refused with no write and no unhandled rejection |
| Successor token | Token replaced during `prepare`: refused before publication; successor lease bytes and store unchanged |
| Lease release failure | After a committed publication and after a primitive refusal: unknown outcome, never success; evidence retained; same process recovers later |
| Containment | Missing `prompts`; `prompts` as link or file; link at `.prompt-store`; root swapped by `prepare`; traversing families; caller-chosen root or scope. Nothing written outside |
| Dormancy | No production source under `apps/*/src` or `packages/*/src` imports either subpath |

Initialization, recovery and reaper predicates themselves are covered by the
existing `book-writer*.test.ts` suites, which this change does not alter.

## Local verification

Base `9bb3796e8b80dfa4d3893a34c370e7701451b32f` plus the uncommitted working tree,
macOS Darwin 25.6.0, Node v22.23.2, pnpm 10.32.1.

| Command | Result |
|---|---|
| `pnpm exec tsc --build packages/types packages/llm packages/storage` | passed |
| `pnpm exec vitest run packages/storage/src/__tests__/book-prompt-writer.test.ts` | 1 file, 23 tests passed |
| `pnpm exec vitest run packages/storage packages/llm packages/types --maxWorkers=4` | 90 files, 1,523 passed, 16 skipped |
| `pnpm typecheck` | passed |
| Temporary strict config over the adapter and its test file | passed; config removed |
| `git diff --check` | passed |

The same three-package run with default parallelism failed 13 and then 21 tests in
eight and nine other files, 19 of the 21 as 5-second timeouts, on a loaded machine;
none was in the new file, and those nine files passed when rerun with two workers.
No run was made on the base without this change, so whether that load sensitivity
predates it is unverified.

Mutants, each applied to the adapter source and then restored:

| Mutant | Failing test |
|---|---|
| Remove `witness.assertActive()` | successor token |
| Replace the `prompts` link guard with a following `stat` | `prompts-link` containment |
| Disable the thenable refusal | asynchronous `prepare` |
| Remove the containment check after `prepare` | root swapped by `prepare` |
| Return the committed result when release fails | both lease-release tests |

Not run: `pnpm test` in full, `pnpm lint` (no Studio change), any Windows or Linux
host, any real book, any provider or network call.

## Platform notes

- No test is skipped on macOS. On Windows the paused-owner and PID 1 cases are
  skipped (no `SIGSTOP`; PID 1 is not a live process there); Windows is unexecuted.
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
- Containment checks are link-free but not atomic against a process that ignores
  the book writer gate.
- A lease release that fails after a refusal raised before the primitive ran
  surfaces as `BOOK_BUSY` with the refusal as its `cause`.
- Network and cross-host roots are uncertified.
- No API, Storyboard, client or activation. AC-6 and every other AC stay incomplete.
