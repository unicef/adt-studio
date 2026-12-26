# SPEC-0011 B2 — process-ownership evidence seam: evidence and residuals (2026-12-26)

Local evidence for one bounded, behaviour-preserving B2 unit of
[#1366](https://github.com/unicef/adt-studio/issues/1366). Base: `develop` at
`9bb3796e8`, not stacked. PR #1470 is not a dependency; this unit touches no
`package.json`, `@adt/types` or `@adt/llm` file. The unit is committed as `7c3ffe394`;
the review fixes listed under [Review fixes](#review-fixes-after-7c3ffe394) follow it.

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

These initial checks ran on macOS Darwin 25.6.0, Node v22.23.2, against the pre-commit
source in a working tree on `9bb3796e8`; that source was then committed as `7c3ffe394`.
They were not repeated in full on the commit itself (see
[Review fixes](#review-fixes-after-7c3ffe394) for what was rerun). `pnpm build` ran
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

## Review fixes after `7c3ffe394`

Two tests in `process-ownership.test.ts` changed; `process-ownership.ts` and
`book-writer.ts` did not.

- The Linux unreadable-procfs case denied every `fs.readFileSync` call, which also hid
  this process's own boot identity, so its refusal did not depend on the target's
  procfs entries. It now denies only reads under `/proc/<owner pid>/` and forwards all
  others, asserts that this process's identity is still readable, and asserts that the
  target's `stat` read was denied.
- The package-boundary case pinned the complete `exports` key list. It now rejects only
  what would expose this module: an export key or target naming `process-ownership`, a
  wildcard pattern, or a directory mapping. Unrelated exports, such as the internal one
  PR #1470 adds, no longer fail it.

Rerun on macOS (same host and Node as above) with those fixes in the working tree:

| Check | Result |
|---|---|
| new `process-ownership.test.ts` | 17 passed, 5 skipped (Linux-only) |
| `pnpm typecheck` (`tsc --build`) | passed |
| strict out-of-tree `tsc -p` over the new module and test | passed |
| all 13 affected files, `--maxWorkers=4` | 167 passed, 21 skipped, 0 failed |

The revised unreadable-procfs case is one of the 5 Linux-only skips: it has been
typechecked but has not executed on any host. `pnpm build` and the mutants were not
rerun after the fixes; production source is unchanged from `7c3ffe394`.

## Focused Docker Linux probe

A single-file probe, not a test-suite run. It imported the built
`packages/storage/dist/process-ownership.js` in a Docker Linux container (Node v22.23.3,
kernel `7.0.12-linuxkit`) and asserted against real processes. The script and its
one-line log are local working files (`.local-docs/b2-next/linux-probe.mjs` and
`linux-probe.log`), not part of the repository. Every assertion passed:

| Probe assertion | Observed |
|---|---|
| running child, recorded with its kernel identity | not proven dead, known live |
| same PID with `startTicks` advanced by one (PID reuse) | proven dead, not known live |
| `bootId` mismatch, and separately `pidNamespace` mismatch, with the container identity removed from the record | neither proven dead nor known live |
| the child after `SIGKILL` and exit | proven dead, not known live |
| `startTicks` comparison inverted in a copy of the built module | killed: the PID-reuse record is no longer proven dead |

The recorded identity included a Docker container ID.

What the probe does not show: it did not run Vitest, `process-ownership.test.ts`, any
`book-writer*` suite or any of the 21 Linux-only cases as written. It did not exercise
unreadable procfs, a permission-denied probe, legacy records without incarnation
evidence, a non-Docker Linux host, a sibling container or a container restart.

## Mutation checks

Each mutant was applied alone to `process-ownership.ts`, run against the new file plus
`book-writer.test.ts` and `book-recovery-copy.test.ts`, then reverted.

| Mutant | Result on this host |
|---|---|
| `EPERM` probe treated as proven dead | killed by 2 new tests; no pre-existing test fails off Linux |
| host check removed from proven-dead | killed by 2 new tests; no pre-existing test fails off Linux |
| host check removed from known-live | killed by 4 new tests and 1 pre-existing recovery-copy test |
| `startTicks` comparison inverted | **not killed here: the line is unreachable off Linux.** Killed on Linux by the probe's PID-reuse assertion ([Focused Docker Linux probe](#focused-docker-linux-probe)); not run against the Vitest file on Linux. |

## Not verified

- No Linux run of the test suite. The only Linux evidence is the focused Docker probe
  above. The 21 skipped Vitest cases did not execute on Linux, including the revised
  unreadable-procfs case and the pre-existing Docker identity checks, and the other
  three mutants were not run there. A Linux CI run of these files is required before
  this unit is treated as verified there.
- No full `pnpm test` or `pnpm lint` run on any host.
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
