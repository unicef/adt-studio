# SPEC-0011 B2 — dormant global known-live owner inspection: evidence and residuals (2026-12-27)

Local evidence for one bounded B2 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366),
on top of the [global prompt writer gate](spec-0011-b2-global-writer-gate-2026-12-27.md). It is the
global counterpart of the book's `assertNoKnownLiveBookOwner`, which the book's recovery copy calls.
It implements the copy-refusal sentence of SPEC-0011's ownership table ("Copy refusal checks active
local leases/admissions and every parseable current/previous reservation owner"), and nothing else
of copy recovery.

- **Base:** a candidate for publication based on `develop` at `e57d15cb8`.
- **Unchanged against the base** (`git diff` empty): `book-writer.ts`, `book-recovery-copy.ts`,
  `book-admission-protocol.ts`, `process-ownership.ts`, `global-prompt-mutations.ts`, the storage
  barrel, `packages/storage/package.json` and all of `packages/types`. No book behaviour changed.

## What changed

- `packages/storage/src/global-prompt-writer.ts` (blob `587147c4`, +72 −2): one new export,
  `assertNoKnownLiveGlobalPromptOwner(rootDir)`, two private read helpers and contract 6 in the
  module header. The gate's admission, recovery, cleanup and release code is unchanged. The owner
  schema import became a value import so the inspection can parse owners with the strict schema.
- New suite `packages/storage/src/__tests__/global-prompt-copy-inspection.test.ts` (blob `2ce89c93`).
- `global-prompt-writer.test.ts` (blob `a445920a`): the module-boundary pins name the new export,
  search for it in the no-production-importer walk, and pin that it reuses the physical key and the
  shared `processOwnerKnownLive` predicate.

It is not in the barrel or the exports map, no subpath export was added and nothing in production
imports or calls it.

## Contract (negative inspection)

1. **Root.** Resolved with the gate's own `physicalRoot`: canonical path, device and inode. A missing
   root or a path below a file is refused with the filesystem's error (`ENOENT`, `ENOTDIR`) and
   nothing is created. A root without a reported identity is refused as busy.
2. **Local state first.** Refused with `GLOBAL_PROMPTS_BUSY` while this process holds or is admitting
   that physical root, in every async context (including the holding scope itself), under any path
   that resolves to it, and whatever the lock on disk currently says or whether it exists.
3. **Every recorded owner.** Every root entry named `.global-prompt-writer.json` or starting with
   `.global-prompt-writer.json.` is inspected. A regular single-link file is read as an owner. A real
   directory's `owner.json`, if listed, is read and its `owner` and `previous` are parsed separately
   with the strict global owner schema, so extra entries and malformed enclosing reservation metadata
   do not hide a parseable owner. Refused if any parsed owner is known-live or unverifiable-live under
   `processOwnerKnownLive` (responding PID without incarnation proof, permission-denied probe,
   paused).
4. **Unknown evidence.** Symbolic links, hard links, FIFOs and other non-regular entries are neither
   followed nor opened; unparsable bytes and records the strict schema rejects (a book owner, an
   extra key) are unknown. Unknown evidence is retained as found and conveys no authority: the
   gate still refuses to admit over it.
5. **Reads cannot become permission.** Each record is read by `lstat`, `open(O_RDONLY|O_NOFOLLOW)`
   and an `fstat` identity match. `O_NOFOLLOW` applies where the platform supplies it; Windows does not provide that flag and was not tested here. Any filesystem error while listing or reading a candidate (for
   example `EACCES`, `ENOENT` for an entry that vanished, `ELOOP`) refuses with
   `GLOBAL_PROMPTS_BUSY: Global prompt ownership could not be inspected...`, carrying the original
   error as `cause`.
6. **Stability.** After the scan the path must still name the same physical directory and the root's
   device, inode, modification and change times must be unchanged; otherwise it refuses with the same
   could-not-be-inspected error.
7. **Nothing changes.** No admission is taken and nothing is written, renamed, removed, cleaned or
   recovered, in the root or anywhere else. Every call probes afresh.

A normal return means only that, at that instant, none of those refusals applied. It is not copy
authorization, not proof that the source is coherent and not writer authority. Copy creation,
validation, activation, provisioning, root selection and Settings remain D (#1368); the resolver
remains C (#1367). Any later copy must inspect again around its own source reads, as the book's copy
does.

## What the tests cover

`global-prompt-copy-inspection.test.ts`: 48 tests, none skipped on this host (47 from the original unit, one added by the descriptor-identity follow-up below). Repeated inspection cases assert both calls and a whole-tree snapshot (entry type, inode, link count and bytes) unchanged; other cases assert their specific refusal or release outcome.
Child processes import the built gate.

| Area | Asserted |
|---|---|
| Real processes | A child holding the gate (after its IPC ready handshake) is refused, also while `SIGSTOP`ped; after `SIGKILL` the inspection passes, the lock's bytes stay, and only the gate's own recovery removes them. A live holder inspected mid-hold finishes and releases normally. An idle child's PID recorded without incarnation evidence is refused until it exits. PID 1 (real `EPERM`) is refused. |
| Not known live | A provably exited PID, a foreign host naming a live PID and a live PID with unverifiable process-namespace evidence pass, retained. |
| Local state | Own scope refused from inside, through a link and from another async context; refused while held after the lock was removed or replaced by a dead owner; refused during admission before any evidence is on disk; a held root moved away is refused under its new name even when its lock names a dead owner, and a copy at the old name is refused by its live owner. |
| Recorded evidence | A live owner in the lock, an owner preparation, the reservation's owner or previous owner, a successor, a retired reservation, a reservation with extra entries or malformed metadata, beside a malformed owner, or under an unknown name sharing the prefix: refused. The same evidence with a provably gone owner: passes. |
| Unknown evidence | Linked lock, hard-linked lock, linked reservation, linked reservation record, malformed bytes, a book owner, an owner with an extra key and a FIFO: passes without following or opening them, and the gate then still refuses, unchanged. |
| Descriptor identity | A reservation `owner.json` whose descriptor's `fstat` is made to report another inode than its `lstat` (synthetic metadata fault; the files are not changed) refuses as could-not-be-inspected without a `cause`, without reading that descriptor and after closing it; source and successor reservation bytes, the whole tree and the root's device, inode, modification time and change time are unchanged, nothing is written or admitted, and the same evidence passes before and after. |
| Read failures | An unreadable lock and an unlistable reservation (mode 0, unprivileged POSIX only) refuse with `cause.code === "EACCES"`. |
| Unstable root | An entry appearing, an entry vanishing and the root replaced during the scan each refuse; nothing changes and a fresh inspection probes again. A missing root, a path below it and a file are refused with `ENOENT`/`ENOTDIR`, creating nothing. |
| Read-only | No `write*`, `rename`, `unlink`, `rm`, `rmdir`, `mkdir`, `symlink`, `link`, `chmod` or `utimes` call; every `open` is `O_RDONLY|O_NOFOLLOW`. |

### Guard removals

Each was applied to the source, the storage package rebuilt (children use `dist/`), the new suite
run, and the source restored and rebuilt. Source (sha256 `3822d302…`) and built module (sha256
`55779c56…`) were identical before and after. All 10 produced failing tests. The receipts do not pin the test-file hash per iteration, so they do not establish that every iteration used the final test revision. The initial admission mutant survived; moving its test observation before disk evidence was created made it fail. The final focused run validates the final test file.

| Mutant | Killed by |
|---|---|
| No local-lease refusal | lock removed; lock replaced by a dead owner; moved held root |
| No admitting refusal | admission before any evidence is on disk |
| Lease matched by canonical path instead of physical key | moved held root |
| Filesystem errors returned as success | unreadable lock; unlistable reservation; entry vanishing; root replaced |
| No stability re-check | entry appearing |
| `previous` ignored | previous owner; previous beside a malformed owner |
| Reservations with extra entries skipped | reservation with extra entries |
| Records followed through links (`stat`, no `O_NOFOLLOW`) | linked lock; read-only open flags |
| Exact lock name only | 10 placement and read-failure cases |
| Liveness not checked | 15 cases, including every real-process case |

The `fstat` identity check after `open` was not mutated in the original unit; see the follow-up below.

## Checks

Checks ran on macOS. The install log records pnpm 10.32.1; the test receipts do not pin the Node version. Runtime source was unchanged throughout these checks. The bounded run and typecheck preceded the last test-only edit; the focused run and strict test compilation followed it.

| Command | Result |
|---|---|
| `pnpm install --offline --frozen-lockfile` | exit 0 |
| `pnpm exec tsc --build packages/types packages/llm packages/storage`, before process cases and each mutant | exit 0 |
| new suite | 47 passing cases within the focused run; no separate retained standalone receipt |
| new suite with the gate, mutation adapter, admission protocol, process-ownership and book recovery copy suites | exit 0: 263 passed, 5 skipped (Linux-only process-ownership cases) |
| all `packages/storage` suites plus API `routes/book-recovery-copy` and `middleware/book-writer-preview`, `--maxWorkers=4` | exit 1: 522 passed, 21 skipped, 23 failed, every failure a 5 s timeout in `history-legacy-open`, `history-proof-continuity`, `history-recovery` and `step-warnings`, none of which imports the gate, at a host load average near 10. One rerun of those four files with `--maxWorkers=2`: exit 0, 80 passed. No timeout was changed. |
| `pnpm typecheck` | exit 0 |
| strict `tsc -p` (`strict`, `noUnusedLocals`, `noUnusedParameters`) over the gate and both test files | exit 0 |
| `git diff --check` | exit 0 |

## Follow-up: descriptor identity (synthetic fault)

A test-only follow-up adds the descriptor-identity case above. Runtime source is unchanged
(`global-prompt-writer.ts` sha256 `3822d302…`, built module `55779c56…`). The case injects the
mismatch by wrapping `fs.fstatSync` for the one descriptor opened on the reservation record; it does
not replace a file between `lstat` and `open`, orchestrate a race or exercise concurrent replacement. It therefore
covers only that a reported identity mismatch is refused, and not that a real replacement on any
filesystem or platform is reported as one.

Checks ran on macOS (darwin-arm64) with Node 22.23.2, pnpm 10.32.1, Vitest 4.1.9 and TypeScript
5.9.3. Installation preceded the final test revision; all final compilation, test and mutation checks below used test file sha256 `2e55cbaa…`:

| Command | Result |
|---|---|
| `pnpm install --offline --frozen-lockfile` | exit 0 |
| strict `tsc -p` (`strict`, `noUnusedLocals`, `noUnusedParameters`) over the gate and the inspection suite | exit 0 |
| `pnpm exec tsc --build packages/types packages/llm packages/storage`, then the inspection suite | exit 0, exit 0: 48 passed |
| Guard removed (the `dev`/`ino`/`nlink` comparison after `fstat` deleted; source `c3c31caf…`, rebuilt module `e10f0ea8…`), rebuilt, inspection suite | build exit 0; suite exit 1: only the new case failed ("expected a refusal"), 47 passed |
| Source restored and rebuilt | build exit 0; source and built module hashes identical to before the mutation |
| inspection, gate, mutation adapter, admission protocol, process-ownership and book recovery copy suites | exit 0: 264 passed, 5 skipped (Linux-only process-ownership cases) |
| `git diff --check` | exit 0 |

No full `pnpm test`, `pnpm typecheck`, lint, Linux or Windows run was made for the follow-up. It adds
56 test lines and this section; the size figures below describe the original unit.

Earlier attempts: two superseded test revisions failed strict compilation (TS2556/TS2352,
then TS2345). Two test invocations exited 1 before running tests: one used the wrong working
directory and one passed an unsplit file list. An earlier mutant result used a superseded test
revision. The final checks and mutant receipts above all use the corrected test hash; those
earlier attempts do not establish final-candidate validation.

## Size

The gate grows by 72 lines and loses 2; the gate suite changes by 7 added and 3 removed lines; the new
suite is 370 lines. With this 142-line record and the specification notes, about 610 lines change,
under the review budget of about 1,000.

## Not verified, and what this does not provide

- No Linux or Windows run, no full `pnpm test`, no `pnpm lint`, no `pnpm build`. Linux kernel
  incarnation evidence (boot id, start ticks, namespace and container identity) was not exercised:
  the "unverifiable namespace" case passes here only because no identity domain exists off Linux, and
  on Linux it relies on the existing predicate's boot-id mismatch rule, untested by this unit.
  `SIGSTOP` and mode-0 cases do not run on Windows.
- Not copy recovery: no copy, snapshot, validation, activation, root selection, provisioning,
  Settings flow, resolver or production caller exists. No AC is closed and B2 is not complete. Error
  texts are provisional.
- The inspection is a point-in-time observation by path. A writer that admits after it returns, or a
  replacement between its last check and a caller's next call, is not excluded. The entry stability
  check relies on directory times: a filesystem with coarse timestamps can miss a change made within
  the same tick, and device-and-inode identity cannot distinguish a root deleted and recreated with a
  reused inode.
- Unknown evidence passes the inspection by design; refusing to copy it, or copying it as retained
  evidence, is the copy's own validation in D.
- A directory reachable through two mounts was not tested.

Additional limits: an incomplete reservation record is unknown until parseable, and a later publication requires fresh inspection. Root-directory timestamps do not detect edits inside existing reservation directories; the protocol treats those records as immutable. A non-regular file substituted between the initial stat and open can block the read. Existing non-regular entries are skipped, but no atomic protection against such replacement is claimed.
