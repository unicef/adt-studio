# SPEC-0011 B2 — process-ownership evidence seam: evidence and residuals (2026-12-26)

Local evidence for one bounded, behaviour-preserving B2 unit of
[#1366](https://github.com/unicef/adt-studio/issues/1366). Base: `develop` at
`9bb3796e8`, not stacked. PR #1470 is not a dependency; this unit touches no
`package.json`, `@adt/types` or `@adt/llm` file. Nothing here is committed or pushed.

## What changed

The three process-ownership checks that lived inside `packages/storage/src/book-writer.ts`
moved, with their bodies unchanged, into `packages/storage/src/process-ownership.ts`:

| New name | Former location in `book-writer.ts` |
|---|---|
| `linuxProcessIdentity(pid)` | `linuxProcess` |
| `processOwnerProvenDead(owner)` | `provenDead` |
| `processOwnerKnownLive(owner)` | the `live` closure in `assertNoKnownLiveBookOwner` |

`book-writer.ts` imports them at its three existing call sites (`recoverableOwner`,
`assertNoKnownLiveBookOwner`, `acquireLease`). The module keeps the default `fs`/`os`
imports, so existing tests that spy on those objects intercept it unchanged. The input
type is `Pick<BookWriterOwner, "pid" | "host" | "linuxProcess">`; no schema was added.

Unchanged: predicate semantics, the `.book-writer.json` lease and reservation formats,
the reservation chain, refusal messages, and the `localLeases`, `abandoned`, `admitting`
and `copyingSources` registries, which stay private to `book-writer.ts`. The module is
not in the package barrel and has no `exports` subpath. No global gate, adapter, API or
lock artifact exists.

## These are evidence predicates, not authority

Neither predicate admits a writer, unlocks a root or authorizes a copy. In particular,
"neither proven dead nor known live" is an unknown, not a permission to copy: a caller
must still enforce its own local leases/admissions and inspect every current and
previous reservation owner. `assertNoKnownLiveBookOwner` continues to do exactly that
for books, and a later global slice must supply its own equivalent. Two tests pin this.

## Checks

macOS Darwin 25.6.0, Node v22.23.2, working tree on `9bb3796e8`. `pnpm build` ran
before the first test run and again, after the mutants were reverted, before the final
run reported below. Vitest ran with `--maxWorkers=4` (mutant runs: `2`).

| Check | Result |
|---|---|
| `pnpm build` | passed |
| `pnpm typecheck` (`tsc --build`) | passed |
| strict out-of-tree `tsc -p` over the new module and test (tests are excluded from the package project) | passed |
| new `process-ownership.test.ts` | 17 passed, 5 skipped (Linux-only) |
| affected suites, unedited: storage `book-writer*` (4 files), `book-recovery-copy`, `database-admission`, `sectioning-book-writer`, `db`, `setup-notes-admission`; API `prompt-writer-mount`, `middleware/book-writer-preview`, `routes/book-recovery-copy` — with the new file, 13 files | 167 passed, 21 skipped, 0 failed |

The 21 skips are Linux-only cases: 5 new and 16 pre-existing. The full `pnpm test`
suite and `pnpm lint` were not run; this unit changes no Studio code.

New tests use real child processes for exited, running and legacy owners, a real
permission-denied probe of PID 1, foreign-host records and a Linux record that this
host cannot verify. Probe outcomes (`EPERM`, `ESRCH`, other) and the "never both true"
matrix use a `process.kill` spy. Linux incarnation tests run only when procfs supplies
this process's identity; they are skipped, not simulated, elsewhere.

## Mutation checks

Each mutant was applied alone to `process-ownership.ts`, run against the new file plus
`book-writer.test.ts` and `book-recovery-copy.test.ts`, then reverted.

| Mutant | Result on this host |
|---|---|
| `EPERM` probe treated as proven dead | killed by 2 new tests; no pre-existing test fails off Linux |
| host check removed from proven-dead | killed by 2 new tests; no pre-existing test fails off Linux |
| host check removed from known-live | killed by 4 new tests and 1 pre-existing recovery-copy test |
| `startTicks` comparison inverted | **not killed here: the line is unreachable off Linux.** Not run on Linux. |

## Not verified

- No Linux or Docker run. The 21 skipped cases, including PID-reuse, boot/namespace
  mismatch, unreadable procfs and the Docker identity checks, did not execute, and the
  `startTicks` mutant is unproven. A Linux CI run of these files is required before
  this unit is treated as verified there.
- No Windows run.
- No macOS or Windows incarnation evidence is added; PID reuse there stays on the
  conservative unverifiable-live path.

## Residuals for the later global slice

No acceptance criterion is closed. Still outstanding: the global writer gate
(reservation chain, owner publication, token-safe release, one winner among
reclaimers), the lock artifact's name and location in the writable global root, global
copy recovery (scan of current and previous reservation owners, source pinning,
validated copy, durable root selection, new root identity, Settings → Prompts),
multi-process global tests, residue cleanup and terminal-refusal guidance.
