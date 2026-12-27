# SPEC-0011 B2 — dormant global prompt writer gate: evidence and residuals (2026-12-27)

Local evidence for one bounded B2 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366),
following the [closed two-domain admission protocol](spec-0011-b2-closed-admission-protocol-2026-12-26.md).

- **Base:** a candidate for publication based on `develop` at `8302c72fe`.
- **Unchanged against the base** (`git diff` empty): `packages/types`, `process-ownership.ts`, the
  storage barrel and `package.json`, and every existing test file except
  `book-admission-protocol.test.ts`, whose module-boundary cases and the comment above its global
  competing-processes block changed.

## What changed

- **New private module** `packages/storage/src/global-prompt-writer.ts`
  (blob `5b477363`). It exports `withGlobalPromptWriter`, `ownsGlobalPromptWriter`,
  `captureCurrentGlobalPromptWriter`, `GlobalPromptReleaseError` and re-exports
  `GlobalPromptBusyError`. It is not in the barrel or the exports map and has no production importer.
- **Protocol** (`book-admission-protocol.ts`, blob `da5afeef`). Recognition of inert artifacts
  (`artifactOwner`) and of an empty preparation (`emptyPreparation`) moved from `book-writer.ts` into
  the private two-instance factory, bodies unchanged, patterns built from each instance's literal
  lock name. For the book name the four patterns are string-identical to the former literals.
- **Book gate** (`book-writer.ts`, blob `6fb3822b`, +6/−40). It imports the two functions.
  `isBookWriterArtifact` keeps its name, signature, barrel export and result. Nothing else changed:
  registries, proof rule, database hooks, error identity and schemas are as before.

## Contract of the gate

- **Partition.** The lock partition is the physical directory: the canonical path the operating
  system resolves, plus device and inode. No logical root id, environment variable, default or
  configuration is read. A missing root fails with the filesystem's `ENOENT` (`ENOTDIR` for a
  file), which is not a busy refusal, and nothing is created. A directory whose device or inode is
  not reported is refused with `GLOBAL_PROMPTS_BUSY`.
- **Aliases.** A link or another letter case that resolves to the same canonical path joins in the
  holding async context. A name reaching the held directory by a different canonical path (the
  directory was moved) is refused in every context.
- **Proof.** A recorded owner is replaced only if the existing `processOwnerProvenDead` predicate
  proves it dead, including a record without kernel incarnation evidence whose process is gone on
  this host under that predicate's namespace and container checks, or if it is this process's own
  token from an admission or release that failed and unwound, for the same physical directory.
- **Scope.** One admission per root, no waiting. Nested calls and background work of the holding
  context join; any other async context is refused without touching the disk. The scope ends when
  the operation settles; later continuations hold nothing.
- **Path-bound writes.** The protocol acts by path. Before the owner record is published, before
  the reservation is released or retired, and before each residue removal, the gate confirms that the
  path still names the admitted directory (same canonical path, device and inode). If it does not,
  admission is refused with `GLOBAL_PROMPTS_BUSY` before the operation runs, nothing more is written
  or removed in the directory now at that path, and the reservation and any owner record stay in the
  admitted directory as evidence. This process recovers them later under that directory's new path.
- **Witness.** Frozen and read-only. It rechecks the scope, the lease, the canonical path, device
  and inode, and the on-disk token and process id.
- **Release.** Only this admission's own lock is removed. If the root moved or was replaced, the
  lock names another token, or removal fails, nothing is removed and `GlobalPromptReleaseError`
  (code `GLOBAL_PROMPTS_BUSY`) replaces the operation's outcome, carrying it as `operation` and
  the release failure as `cause`. Nothing the operation did is undone; the caller must re-read.
- **Cleanup.** After admission, only this domain's recognized inert artifacts whose owner passes the
  proof rule are removed, each only while the root is unmoved. Unknown files, empty preparations, book artifacts and unprovable owners stay.

## What the new test file covers

`packages/storage/src/__tests__/global-prompt-writer.test.ts`, 81 tests, none skipped on this host.
Child processes import the built module and are stopped, paused and killed with real signals.

| Area | Asserted |
|---|---|
| Root identity | Missing root and file root refused, nothing created; unreported inode or device refused; link and letter-case aliases join in context and are refused elsewhere and across processes; two directories are independent; a moved root is refused under its new path, neither it nor a copy placed at the old path is released, and the moved directory recovers later; a root replaced right after its reservation, or right after its owner record, is published is refused before the operation runs, the replacement stays byte-identical and the admitted directory keeps its evidence byte-identical and recovers later |
| Lifetime and scope | Exact private owner record for the operation only; errors and rejections pass through; nested and background joins; second async context refused with an unchanged tree; expiry for leftover continuations; nested witness expiry; replaced token refused by witness and release; re-entry during admission refused |
| Recorded owners | Live and paused (`SIGSTOP`) processes never displaced; killed owner recovered; an owner without incarnation evidence recovered only after its process exits; foreign host, permission-denied probe (PID 1), malformed bytes, book-domain record, extra owner key, hard-linked and linked owner retained byte-identical, twice |
| Strict reservation (regression) | A dead owner's reservation with an extra top-level key, an extra owner key, the book format, or an unrelated file beside the record is retained and refused |
| Competition and interruption | One of six processes admitted on a fresh and on a dead-owner root; `SIGKILL` at nine boundaries (reservation, owner publication, retirement, inside the gate, release; before and after) reopens with committed files intact and no residue; repeated killed reclaimers; orphan successors; a delayed successor cannot replace a new live owner |
| Faults and unknown outcomes | One transient `EPERM`/`EBUSY`/`EACCES` at five boundaries is retried; a persistent one is bounded at five attempts, keeps its evidence, is refused to another process and recovers in this process; a failed release after the operation returned, threw, resolved or rejected carries that outcome and leaves its side effect; with joined scopes, only the scope that settles last reports it, so a caller observes it only by awaiting joined background work; another root's unwound token grants nothing |
| Residue and isolation | Only recognized artifacts of provably gone owners are removed; an anonymous empty preparation is kept; a root replaced mid-cleanup by a copy that holds a further removable artifact is refused before the operation runs and the copy stays byte-identical; a directory shared with a live book writer and database pin, and one holding a stranded book lock and mutex, stay byte-identical in the other domain |
| Boundary | Export list; not in the barrel or exports map; exact import list; no environment, provisioning or probe of its own; no production importer |

## Checks

macOS 26.6.2 (Darwin 25.6.0), Node v22.23.2, pnpm 10.32.1, on the final tree, in this order.
Every Vitest run used `--maxWorkers=4`; counts are from each run's JSON report.

| Check | Result |
|---|---|
| `pnpm exec tsc --build packages/types packages/llm packages/storage`, before any process case | exit 0; built gate `a6a04e14`, built protocol `aa83a4c3`, built book gate `eeae1845` |
| strict `tsc -p` on a separate configuration with `noUnusedLocals` and `noUnusedParameters` that includes both edited test files | exit 0, no output |
| `pnpm typecheck` | exit 0 |
| new test file alone | exit 0; 81 passed, 0 failed, 0 skipped |
| all `packages/storage` suites with API `prompt-writer-mount`, `middleware/book-writer-preview`, `routes/book-recovery-copy` and `services/export-service` (29 files) | first run: exit 1; 552 passed, 21 skipped, 1 failed. The failure was the existing `history-recovery` case "asynchronous inspection retains damaged-history diagnostics and closes statements on abort" reaching the default 5 s test timeout (5,063 ms). That suite imports the book writer, whose only code change here is the artifact-recognizer relocation. Alone it passed in 998 ms (36 passed). Second full run: exit 0; 553 passed, 21 skipped (Linux-only), 0 failed, that case at 3,856 ms. No timeout was changed. The cause of the first-run timeout was not established, and this record does not assert that the change is free of regressions |
| `git diff --check` | exit 0 |

No process importing a built module was left running afterwards.

### Mutants

Each was applied alone to the source, `tsc --build` was run so child processes used the mutated
build, and five files ran: the new file, `book-admission-protocol`, `book-writer`,
`book-writer-recovery` and `book-writer-failures` (199 tests). Clean hashes before and after the
whole series were identical: source `5b477363` and `da5afeef`, built `a6a04e14`, `aa83a4c3`, `eeae1845`.
The last three remove one root check each; each is failed by exactly its own regression case.

| Mutant | Mutated build | Failed |
|---|---|---:|
| Unwound token not bound to the physical root | gate `542f3963` | 3 |
| Release skips the token comparison | gate `e8218dee` | 1 |
| Registry keyed by path spelling | gate `63bdd478` | 4 |
| Cleanup ignores the proof rule | gate `8ab49b89` | 1 |
| Recognizer built from the book lock name | protocol `038302ab` | 7 (all global) |
| Recognizer built from the global lock name | protocol `02b3f7fb` | 5 (4 book, 1 global) |
| Another async context joins a held root | gate `25827e4d` | 3 |
| Any recorded owner is recoverable | gate `f073a5e8` | 18 |
| Release ignores a moved or replaced root | gate `371d60cc` | 1 |
| Witness ignores a moved or replaced root | gate `8121b4d3` | 1 |
| Unreported identity accepted | gate `7bdc57c2` | 2 |
| Release failure hidden behind the operation's result | gate `bfcefa4c` | 8 |
| Scope stays active after it settles | gate `01f89e2f` | 1 |
| Owner published without confirming the admitted root | gate `f1fbeaf7` | 1 |
| Reservation released wherever the path points | gate `a9ad539a` | 1 |
| Residue removed wherever the path points | gate `66462017` | 1 |

## Size exception requested

The change is 1,233 added and 59 removed lines in code, tests and the spec files, plus this
record (149 lines), against a review budget of about 1,000. An exception is requested, not assumed. The new
test file is 856 lines and the module 285, of which 56 are its contract comment. Splitting the
recognizer move out would leave a helper-only change with no user of the global instance; splitting
tests out would leave authority or lifetime rules unpinned. If the exception is refused, the witness
and its cases are the one part that could move whole to the mutation adapter unit, its only consumer.

## Not verified, and what this does not provide

- No Linux or Windows run, no full `pnpm test`, no `pnpm lint`, no `pnpm build`. Kernel
  incarnation, PID-namespace and container cases of the shared predicate are covered only by its own
  Linux-only tests, which were skipped here. Device and inode on Windows filesystems were not observed.
- Not a mutation adapter: no prompt is read or written, and no AC is closed. Root location and
  provisioning, copy recovery and its known-live inspection, an exported artifact predicate,
  readers, production callers and user guidance do not exist. Refusal texts are provisional.
- A directory reachable through two mounts was not tested; the moved-directory case stands in for
  "same device and inode, different canonical path".
- The proof rule's own-token clause requires that no local lease exists. In this gate an admission
  is attempted only then, so that sub-condition has no separate case; the async-context refusal
  that precedes it does.
- Each root check precedes a path-based call; a replacement made between the check and the call
  itself is not excluded, and no atomicity against a concurrent rename of the root is claimed. A
  replacement made while the reservation itself is being published leaves that reservation in
  whichever directory the path named at that moment.
- A held root deleted during the scope makes release fail with `GlobalPromptReleaseError`.
- Identity is the canonical path plus device and inode. A root deleted and recreated at the same
  path with a reused device and inode cannot be told apart from the admitted directory.
- A future mutation adapter must distinguish `GlobalPromptReleaseError`, which carries the
  operation's outcome because the operation ran, from a busy refusal before the operation ran,
  and must not retry the former as if nothing had happened.
- The six-process start is not synchronised. Mutants were run against rebuilt code only.
