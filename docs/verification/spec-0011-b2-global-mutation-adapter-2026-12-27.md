# SPEC-0011 B2 — dormant global prompt mutation adapter: evidence and residuals (2026-12-27)

Local evidence for one bounded B2 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366),
on top of the [global prompt writer gate](spec-0011-b2-global-writer-gate-2026-12-27.md) and the
[B1 storage primitives](spec-0011-b1-prompt-storage-primitives-2026-12-21.md). It is the global
counterpart of the [book prompt writer adapter](spec-0011-b2-book-prompt-writer-2026-12-26.md).

- **Base:** a candidate for publication based on `develop` at `7f953423b`.
- **Unchanged against the base** (`git diff` empty): the global gate `global-prompt-writer.ts`
  (blob `5b477363`), `book-writer.ts`, `book-admission-protocol.ts`, `book-prompt-writer.ts`, the
  storage barrel and `package.json`, and all of `packages/llm`.

## What changed

- **New private module** `packages/storage/src/global-prompt-mutations.ts` (blob `ca879259`). It
  exports `mutateGlobalPrompt`, the gate-free reads `readGlobalPromptNamespace` and
  `listGlobalPromptVersions`, `GlobalPromptOutcomeUnknownError`, and re-exports `PromptStoreError`.
  It is not in the barrel or the exports map and has no production importer. No subpath export was
  added: no consumer exists yet.
- **Schemas** (`packages/types/src/prompt-storage.ts`, blob `d970dd01`, +38): `GlobalPromptRoot`,
  `GlobalPromptTarget`, `GlobalPromptOutcomeUnknownCode`, and `GlobalPromptMutationKind`,
  `GlobalPromptMutation` and `GlobalPromptMutationEnvelope`, which refer to the book's
  definitions rather than redefining them: the four kinds and their inputs are the same. B1 decides
  what each means for a global target.
- **Tests**: a new adapter suite; three cases added to the gate's suite; one dormancy pin in each of
  `global-prompt-writer.test.ts`, `book-admission-protocol.test.ts` and `book-prompt-writer.test.ts`
  now names the new adapter as the one additional importer of the gate and of the B1 internal
  subpath, respectively.

## Contract of the adapter

- **Two identities.** `rootDir` is the physical directory. The gate admits a mutation for its
  canonical path, device and inode, and B1 publishes below that canonical path
  (`<root>/.prompt-store`, beside the gate's lock). `rootId` is the logical identity B1 mixes into
  every revision. It selects, joins and grants no lock: one directory named with two ids is one lock
  and two revision spaces, and two directories sharing an id are two locks.
- **Missing root.** A missing root, or one that is not a directory, is refused with
  `PROMPT_INVALID_INPUT` before any admission, for reads and mutations. Nothing is created. Choosing,
  defaulting or provisioning the root belongs to D.
- **Admission.** One admission per call through `withGlobalPromptWriter`, refused with
  `GLOBAL_PROMPTS_BUSY` under contention, never queued. From admission to the primitive's read-back
  the call is synchronous. A call in a scope that already holds the root joins it, and each joined
  call is its own publication.
- **`prepare`.** It runs inside the gate, is trusted, and must synchronously return exactly
  `{ kind, input }` as plain data. A thenable is refused, and a rejected promise is marked handled.
  A non-cloneable value or any other top-level key is also refused before anything is written. It
  is handed only the frozen `{ canonicalRootDir }`. Whatever it does itself, including a nested
  mutation, is its own side effect; a nested publication makes the outer call's revision stale, so
  the outer call conflicts.
- **After `prepare`, before the one primitive.** The root is resolved again and must still be the
  admitted directory by canonical path, device and inode, otherwise `PROMPT_PATH_UNSAFE`. Then the
  gate's witness is re-checked (scope, lease, on-disk token and process, identity), otherwise
  `GLOBAL_PROMPTS_BUSY`. These checks act by path and do not exclude a replacement made between a
  check and the call that follows it.
- **Outcomes.** If the lease cannot be released after the primitive was invoked, the adapter throws
  `GlobalPromptOutcomeUnknownError` (`GLOBAL_PROMPT_OUTCOME_UNKNOWN`). It carries the primitive's
  result or error and the release failure, and it is not a `GLOBAL_PROMPTS_BUSY` refusal. If the
  release fails before the primitive was invoked, the adapter throws the gate's
  `GlobalPromptReleaseError`, carrying this call's own refusal as `operation`. Every
  `PROMPT_PATH_UNSAFE` is an unknown outcome, as in B1. In a joined call the release failure belongs
  to the scope that settles last. The caller must re-read before reporting or retrying. Nothing is
  rolled back.
- **Reads.** `readGlobalPromptNamespace` and `listGlobalPromptVersions` take no admission, write
  nothing and clean nothing. They stay available under a live, paused or dead writer. They are the
  book adapter's two reads for a global target, not a resolver.

## What the tests cover

`packages/storage/src/__tests__/global-prompt-mutations.test.ts`: 24 tests, none skipped on this
host. Child processes import the built modules.

| Area | Asserted |
|---|---|
| Operations | Save, no-op Save, Restore, Use default as a shipped-default selection and its no-op, create-variant only for a model candidate, an unresolved snapshot only of the target's own candidate; per-candidate namespaces; nothing but `.prompt-store` remains and the scope is released |
| Revisions | Stale revisions conflict, including after a managed A→B→A, with the current state attached; an unchanged Save is a no-op; generations count |
| Logical vs physical | Another `rootId` gives other revisions and conflicts, yet names the same lock (busy while held); the same `rootId` on another directory is an independent lock |
| `prepare` | Runs inside the gate and is handed only the frozen canonical root, also when the root is named through a link; async, rejected, thenable, hostile getter, unknown kind, extra top-level key (`rootDir`, `scope`, `rootId`), array and missing preparation refused, with no write and no unhandled rejection; a caller error passes through; a missing revision stays `PROMPT_REVISION_REQUIRED`; a nested publication makes the outer call conflict; calls joined to a caller's scope each publish, and the last scope releases |
| Root | Missing root, a file and a path below a file refused for reads and mutations, with `prepare` not run and nothing created; a book scope, traversing family or model id and a malformed root identity refused; a linked `.prompt-store` writes nothing outside; a root replaced during `prepare` by a directory or a link gives `PROMPT_PATH_UNSAFE` inside a release failure, the replacement stays byte-identical and the admitted directory recovers later; a lock token replaced during `prepare` publishes nothing and keeps the successor's bytes; `PROMPT_PATH_UNSAFE` raised after the commit is passed on and the commit is readable |
| Release failures | After a publication: unknown outcome carrying the result, the lock retained, then recovered by this process; after a primitive refusal: unknown outcome carrying it; before the primitive: the gate's release error carrying the refusal; inside a caller's scope: the nested call returns and the caller's scope reports |
| Other processes | A live owner is refused without running `prepare` or writing, while reads work; a dead owner's stranded lock leaves reads available and is recovered by the next mutation; exactly one of six processes saving against one revision publishes |
| Boundary | Export list; not in the barrel or the exports map; exact import list; no environment, provisioning or filesystem writes of its own; no production importer |

Added to `global-prompt-writer.test.ts` (gate unchanged):

- A continuation registered inside a nested scope, run after that scope settled while the outer
  scope still holds, is refused rather than joined.
- A witness called from another async context while its own scope is still active is refused,
  both from a context with no scope and from one holding another root.
- A recognized inert artifact whose removal fails does not block admission: the operation runs,
  the artifact stays byte-identical after five attempts, and a later admission removes it.

These use deferred-promise handshakes, not timers.

## Checks

macOS 26.6.2 (Darwin 25.6.0), Node v22.23.2, pnpm 10.32.1, on the final tree.

| Command | Result |
|---|---|
| `pnpm exec tsc --build packages/types packages/llm packages/storage`, before any process case and before each mutant | exit 0; built adapter `dd662619`, built gate `a6a04e14` (as on the base) |
| new adapter suite alone | 24 passed |
| adapter, gate, protocol and book adapter suites | 201 passed |
| all `packages/storage` suites, `packages/llm` `prompt-store`, API `prompt-writer-mount`, `middleware/book-writer-preview`, `routes/book-recovery-copy` and `services/export-service` (31 files), `--maxWorkers=4` | first run: exit 1. The four API files could not resolve `@adt/pipeline`, which had not been built in this fresh checkout: three files loaded no tests and `prompt-writer-mount` failed all 13 of its cases at that import. Every other file passed, including the existing `history-recovery` case that earlier exceeded its 5 s timeout (995 ms here). After `pnpm typecheck` had built every package, the one rerun gave exit 0: 606 passed, 21 skipped (Linux-only), 0 failed. That case took 3,657 ms. No timeout was changed. |
| `pnpm typecheck` | exit 0 |
| strict `tsc -p` with `noUnusedLocals` and `noUnusedParameters` over the adapter and the four new or changed test files | exit 0 |
| `git diff --check` | exit 0 |

The rerun's 606 are the #1479 baseline of 553 plus 24 adapter cases, 3 gate cases and the 26
`prompt-store` cases. No process importing a built module was left running.

### Mutants

Each was applied to the source, rebuilt, run against its suite, and reverted; source and built hashes
were then confirmed identical. All 12 were killed.

| Mutant | Killed by |
|---|---|
| Gate: a join ignores whether the inherited scope is active | leftover continuation of a settled nested scope |
| Gate: the witness ignores the calling context | witness from another async context |
| Gate: cleanup rethrows a removal failure | unremovable inert artifact |
| No root re-check after `prepare` | root replaced by a directory or a link (2) |
| No witness re-check before the primitive | lock token replaced during `prepare` |
| A release failure after the primitive is not an unknown outcome | release failures after a publication and after a refusal (2) |
| A release failure before the primitive drops this call's refusal | 4 cases |
| A thenable is not refused | asynchronous preparations (unhandled rejection) |
| The logical root id is not passed to the primitive | logical vs physical |
| Reads take the gate | 5 cases, including reads under a live owner |
| The envelope is not enforced | malformed preparations (2) |
| The root is not resolved before the gate | missing root |

The witness's comparison `current.lease !== lease` was not mutated on its own: while the original
scope is active, an active scope for the same root in another context holds the same lease, so the
clause cannot be reached separately.

## Size

The change is 108 added and 5 removed lines in tracked code and tests, plus the 253-line module and
the 478-line test file, for 839 added lines in code and tests. With 16 added and 1 removed in the
specification files and this 160-line record, 1,015 lines are added against a review budget of about
1,000. A size exception for the 1,021 changed lines is requested, not assumed.

## Not verified, and what this does not provide

- No Linux or Windows run, no full `pnpm test`, no `pnpm lint`, no `pnpm build`. Linux-only cases of
  the shared ownership predicate were skipped here. Windows sharing violations are simulated by
  injected error codes, not observed.
- Not activation: no production caller, root location, default, provisioning, migration, legacy
  projection or resolver exists, and the trusted digests and the legacy-retention acknowledgement
  remain the caller's obligations under B1. Known-live inspection for copy recovery, copy recovery
  itself and Settings → Prompts remain later units. No AC is closed. Error texts are provisional.
- `prepare` is trusted caller code. The adapter refuses its malformed results, but it does not
  constrain or undo what `prepare` does to the filesystem.
- The root checks act by path. A root replaced or deleted between the last check and a primitive's
  own path-based call is not excluded, and no atomicity against concurrent hostile replacement is
  claimed. Device-and-inode identity cannot distinguish a root deleted and recreated with a reused
  device and inode.
- A root replaced during `prepare` is reported inside the gate's release failure, because the gate
  cannot release a lock in a directory that has moved. A caller that tests only `code` sees
  `GLOBAL_PROMPTS_BUSY` there. The primitive did not run, and the class and `operation` say so.
- A directory reachable through two mounts was not tested.
