# SPEC-0011 B2 — book admission protocol module: evidence and residuals (2026-12-26)

Local evidence for one bounded, behaviour-preserving B2 unit of
[#1366](https://github.com/unicef/adt-studio/issues/1366). Base: `464eb59ca`. The checks
below ran against the working tree on that base; that source was then committed as
`84493c08c`. One test-only correction follows it, listed under
[Review fix](#review-fix-after-84493c08c).

## What changed

The on-disk mechanics of book admission moved, with their bodies unchanged, from
`packages/storage/src/book-writer.ts` into `packages/storage/src/book-admission-protocol.ts`:

| Moved | Visibility in the new module |
|---|---|
| `BookBusyError` | exported; `book-writer.ts` re-exports it |
| `lockName` (`.book-writer.json`, fixed) | exported |
| `changeLease`, `entryExists`, `readOwner`, `readReservation`, `publishOwner` | exported (called by `book-writer.ts`) |
| `syncLeaseDirectory`, `publishReservation` | private |
| `reserveAdmission` | exported |

One signature changed. `reserveAdmission(dir, owner, recoverable, markIssued)` takes the
recovery decision as a callback where it called `recoverableOwner(dir, owner)` twice.
`book-writer.ts` passes `recorded => recoverableOwner(dir, recorded)`, so the decision
and its inputs are the same. A line comparison of the removed text against the new
module found no other difference besides `export` keywords and comments.

Unchanged and still private to `book-writer.ts`: `recoverableOwner`, the `localLeases`,
`abandoned`, `admitting` and `copyingSources` registries, `acquire`/`acquireLease`
(including `markIssued`, the `changed`/`published` release rule and the "could not be
recovered" wrap), database mutex handling, artifact recognition and cleanup, copy
recovery, and the writer scope and witness.

`BookBusyError` is still one constructor: the barrel, `book-writer.js` and the new
module export the same class, and no importer changed. The module is not in the package
barrel and has no `exports` subpath; `package.json` is untouched. It keeps the default
`fs` import, so in-process spies and the child-process `fs` patches still intercept it.
There is no factory, configuration, lock-name parameter, schema or new caller, and no
global gate, lock artifact or recovery flow.

## Checks

macOS Darwin 25.6.0, Node v22.23.2. `pnpm build` ran before any test that imports
`dist`, and again after the mutants were reverted. Vitest ran with `--maxWorkers=4`.

| Check | Result |
|---|---|
| refusal-message tests alone, against the unmodified base source | 7 passed |
| `pnpm build` | passed |
| `pnpm typecheck` (`tsc --build`) | passed |
| strict out-of-tree `tsc -p` over the new module, `book-writer.ts` and the new test, with unused locals and parameters rejected (tests are excluded from the package project) | passed |
| new `book-admission-protocol.test.ts` | 29 passed |
| affected suites, unedited — storage `book-writer*` (4 files), `process-ownership`, `book-recovery-copy`, `database-admission`, `sectioning-book-writer`, `db`, `setup-notes-admission`, `book-prompt-writer`; API `prompt-writer-mount`, `middleware/book-writer-preview`, `routes/book-recovery-copy`, `routes/step-status-admission` — with the new file, 16 files | 233 passed, 21 skipped, 0 failed |

The 21 skips are pre-existing Linux-only cases. The full `pnpm test` suite and
`pnpm lint` were not run; this unit changes no Studio code.

### What the new tests pin

- **Refusal text.** Existing assertions match only the `BOOK_BUSY` substring. The exact
  message is now pinned through `withBookWriter` and `retainBookDatabase` for the
  default refusal, a persistent sharing violation, hardlinked owner evidence, owner
  bytes the filesystem will not accept, and the wrap of a non-busy failure. These seven
  cases were written first and passed on the unmodified source.
- **Error identity.** One constructor through all three modules; `name` and `code`
  unchanged.
- **Recovery authority.** The callback is asked about the recorded lock owner and about
  every chain owner in order. A rejection at any depth refuses with the directory
  listing and record bytes unchanged and without `markIssued`. An approving callback
  does not waive a malformed chain.
- **`markIssued` ordering.** It fires before a root or successor reservation, or its
  preparation, exists on disk.
- **Release.** A refused chain admission retires only its own successor and leaves the
  predecessor root byte-identical. Completion renames the root away first, then removes
  the chain. Either release throws and removes nothing once the root has changed.
- **Stale root.** A successor claimed while the root is replaced is withdrawn.
- **Boundary.** The module's export list, its absence from the barrel and `exports`
  map, `book-writer.ts` as its only production importer, and its imports
  (`@adt/types`, `node:crypto`, `node:fs`, `node:path` only).

## Mutation checks

Each mutant was applied alone to `book-admission-protocol.ts`, run against the new file
plus `book-writer.test.ts`, `book-writer-failures.test.ts`,
`book-writer-recovery.test.ts` and `database-admission.test.ts`, then reverted. The
line comparison above was repeated after the last revert and was identical. `dist` was
not rebuilt per mutant, so child processes in those suites ran the unmutated build.

| Mutant | Result |
|---|---|
| `markIssued` called after publication (both branches) | killed by 2 new tests; no pre-existing test failed |
| chain-owner callback check removed | killed by 4 new tests and 6 pre-existing tests |
| root retired on a refused chain admission | killed by 1 new test and 1 pre-existing test |
| root revalidation removed from `release` | killed by 2 new tests; no pre-existing test failed |

## Review fix after `84493c08c`

One line in `book-admission-protocol.test.ts` changed; no production source did.

The only-production-importer case walks `packages`, `apps` and `scripts` and skipped
build output by directory name, but not `release`, the gitignored Electron packaging
directory under `apps/desktop`. A bundled API server there carries esbuild path
comments naming the module, so the case would fail on a machine that had packaged the
desktop app. `release` is now in the skipped names.

Shown with a temporary synthetic file at
`apps/desktop/release/synthetic-fixture/resources/api-server/api-server.mjs` containing
such a path comment. `apps/desktop/release` did not exist beforehand and was removed
afterwards. Same host and Node as above.

| Check | Result |
|---|---|
| test as committed in `84493c08c`, fixture present | 1 failed (that case, listing the fixture), 28 passed |
| corrected test, fixture present | 29 passed |
| corrected test, fixture removed | 29 passed |
| strict out-of-tree `tsc -p` over the new module, `book-writer.ts` and the corrected test | passed |

Limits: the fixture is synthetic; no real desktop package was built. `pnpm build`,
`pnpm typecheck`, the other affected suites and the mutants were not rerun, since
production source is unchanged from `84493c08c`.

## Not verified

- No Linux or Windows run. The 21 Linux-only cases did not execute.
- No full `pnpm test` or `pnpm lint` run.
- The revalidation of the root immediately after a successor is claimed is covered by
  the stale-root test but was not mutated.
- The mutants were not run against a rebuilt `dist`, so the multi-process tests did not
  exercise them.

## Residuals for the later global slice

No acceptance criterion is closed and no capability was added. This unit only makes the
existing reservation and publication mechanics importable inside `@adt/storage` and
directly testable. Still outstanding, and deliberately undecided here: the global
writer gate and its own recovery authority and registries, the lock artifact's name and
location in the writable global root, global copy recovery, multi-process global tests,
residue cleanup and terminal-refusal guidance. `lockName` and the artifact names remain
book-specific; a global slice must not reuse them by parameterizing this module without
its own review.
