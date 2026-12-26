# SPEC-0011 B2 — closed two-domain admission protocol: evidence and residuals (2026-12-26)

Local evidence for one bounded B2 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366),
following the [book admission protocol module](spec-0011-b2-admission-protocol-2026-12-26.md).

- **Base:** `develop` at `073636f45`. Branch head before this revision: `987a6b0a`.
- **Production code** is byte-identical to commit `51b812504`:
  `book-admission-protocol.ts` blob `1ed4af80`, `prompt-storage.ts` blob `00cc28a1`.
- **Test file** differs from `51b812504` and `987a6b0a` only by 77 added lines, none removed or
  edited: the two [chain cycle cases](#chain-cycle-cases), 59 → 61 tests, blob `c076f14c` →
  `61feed6a` (`git hash-object` ids). The cycle guard itself is unchanged.

## What changed

- **Types** (`packages/types/src/prompt-storage.ts`). Strict `GlobalPromptWriterOwner` requires
  `format: "adt-global-prompt-owner-v1"` beside the book owner's `token`, `pid`, `host` and
  `linuxProcess`, with no `coordinatedDatabases`. Strict `GlobalPromptWriterReservation` has format
  `adt-global-prompt-admission-v1`. `GlobalPromptBusyCode` is `GLOBAL_PROMPTS_BUSY`. The format is
  what separates the domains: a book owner without the optional `coordinatedDatabases` otherwise
  has the same fields, and with it each strict schema rejects the other domain's owner and record.
- **Protocol** (`packages/storage/src/book-admission-protocol.ts`). The existing bodies are wrapped,
  otherwise unchanged, in a non-exported `admissionProtocol` called exactly twice with literal lock
  name, format, parsers, error and messages. The book instance keeps its export names;
  `globalPromptAdmission` is frozen and uses `.global-prompt-writer.json` and `GlobalPromptBusyError`.
- **Authority.** No caller can add a domain or supply a lock name, format, schema, error or message.
  The two existing per-call callbacks remain parameters of `reserveAdmission` in both domains:
  `recoverable`, the caller's recovery authority, and `markIssued`.
- **Exports.** The `@adt/storage` barrel and `package.json` are unchanged. The `@adt/types` barrel
  re-exports `prompt-storage.ts` wholesale, so the three new schemas are public exports there.
- **Unchanged against the base.** `book-writer.ts` (blob `3f74fd8c`), storage `index.ts` and
  `package.json`, `output-freshness.ts`, types `index.ts`, and the book schemas and bytes.
  `book-writer.ts` is the only production importer; nothing in production uses the global instance.

## What the test file covers

Recovery-authority, `markIssued`-ordering, release, stale-root and chain-cycle cases run once per
domain, and each refusal must be that domain's error only. Global cases pin the four exact
`GLOBAL_PROMPTS_BUSY` texts, exact bytes and modes. Isolation cases show each schema rejecting the
other domain's record and each instance failing to read the other's owner or reservation without
asking the predicate, calling `markIssued` or changing a byte. In the process case four children on
the built module compete for the global root reservation and exactly one publishes it; after it is
killed its evidence is byte-identical and an approving predicate claims the single successor.
Boundary cases pin the export list, the two literal instantiations and the production-reference scans.

### Chain cycle cases

The chain walk refuses when it meets an owner token a second time; without that check a reservation
recorded as its own successor is re-read forever inside one synchronous call. Per domain, the
directory holds a root reservation of owner A and, at the successor path named by A's token, a
schema-valid record with A as root, predecessor and owner. The real `reserveAdmission` of the built
module runs in a child process with an approving predicate, so the test process can kill it.

- **Deadlines.** The child reports that it loaded the module (15 s); only then is the operation
  started and timed (10 s); exit after reporting has a separate 5 s limit. Readiness, operation,
  missing-report and exit failures are distinct. Nothing sleeps; running children are killed and awaited.
- **Pass condition.** Only a report passes, never a timeout: this domain's error name, code and
  default message, the predicate asked once about A, `markIssued` not called, the directory
  byte-identical, and the child ended by itself with code 0 and no signal.

## Current checks

macOS Darwin 25.6.0, Node v22.23.2, on `987a6b0a` plus the 77 test lines, in this order. Counts are
from the Vitest JSON report of each run; every Vitest run used `--maxWorkers=4`.

| Check | Result |
|---|---|
| `tsc --build`, before any process case | exit 0; source `1ed4af80`, built module `0110a91a` |
| cycle cases only (`-t "chain cycle"`) | exit 0; 2 passed (76 ms, 72 ms) |
| cycle check removed from source (`dfc57800`), `tsc --build` | exit 0; built module `ad07a246`, no `seen.has(` in it |
| cycle cases only, on that mutant | exit 1; 2 failed, both with the operation-deadline message (10,082 ms, 10,079 ms) |
| source restored, `git diff --exit-code`, `tsc --build` | exit 0, empty; source `1ed4af80`, built module `0110a91a` |
| cycle cases only | exit 0; 2 passed |
| `book-admission-protocol.test.ts` | exit 0; 61 passed, 0 failed, 0 skipped |
| that file with the 15 other affected storage and API admission suites | exit 0; 265 passed, 21 skipped (Linux-only), 0 failed |
| `pnpm typecheck` | exit 0 |
| `tsc -p` on a separate configuration with `noUnusedLocals` and `noUnusedParameters` that includes the test file, which the package projects exclude | exit 0, no output |
| `git diff --exit-code 987a6b0a -- packages apps`, excluding the test file | exit 0, empty |

No process importing the built module was left running after any of the five test runs.

## Earlier mutation checks (historical, not repeated)

Run on `51b812504`, before the rebase onto `073636f45` and before the cycle cases; the mutated
source is the same blob `1ed4af80` as now. Each mutant was applied alone and run against the then
59-test file plus `book-writer.test.ts`, `book-writer-failures.test.ts`,
`book-writer-recovery.test.ts` and `database-admission.test.ts` (152 tests, 16 Linux-only skips).
In a **source-only** run the built module's hash was `0110a91a` before and after, so child processes
ran unmutated code. In a **source and dist** run `tsc --build` ran with the mutant applied, the
built hash changed and its text was checked; the source was then restored and rebuilt to `0110a91a`.

| Mutant | Run | Failed | Book protocol cases | Global, isolation, process, boundary | Other four suites |
|---|---|---:|---:|---:|---:|
| 1. global instance given the book lock name | source-only | 21 | 0 | 21 | 0 |
| | source and dist (`7cd2bbaa`) | 21, same tests | 0 | 21 | 0 |
| 2. global instance throws `BookBusyError` | source-only | 13 | 0 | 13 | 0 |
| 3. global instance given the book reservation format | source-only | 7 | 0 | 7 | 0 |
| 4. chain-owner predicate check removed | source-only | 15 | 4 | 5 | 6 |
| | source and dist (`fbb97fc6`) | 15, same tests | 4 | 5 | 6 |
| 5. `markIssued` called after publication | source-only | 4 | 2 | 2 | 0 |

The six other-suite failures under mutant 4 are in `book-writer-recovery.test.ts` (4),
`book-writer-failures.test.ts` (1) and `book-writer.test.ts` (1). The process case fails under
mutants 1 to 4 in both kinds of run; which side of the process boundary produced each failure was
not analysed. `pnpm build` and the `packages/types` suites (409 passed) passed then, not since.

## Size exception requested

The change is 1,188 raw added and removed lines against the base, over the roughly 1,000-line review
budget, and 774 ignoring whitespace. An exception is requested, not assumed. The test file is
+529/−170 raw and +408/−49 ignoring whitespace, and the protocol module +184/−128 and +98/−42,
because the shared code and cases moved one indentation level into the per-domain factory and
suite; 77 added test lines are the cycle cases and their harness. This record is 130 lines; the
types and spec files account for 47 changed lines. Splitting the global cases out would leave the second domain unpinned.

## Not verified, and what this does not provide

- No Linux or Windows run (Linux-only cases skipped), no full `pnpm test`, no `pnpm lint`.
- This is not a global writer gate, and no acceptance criterion is closed. The global instance has
  no recovery authority, registry, lease lifetime, token-checked release, root location or
  provisioning, residue cleanup, copy recovery, adapter, production caller or user guidance; its
  default refusal text is provisional. The tests supply authority through an injected predicate.
- Only the one-record cycle has a case. A longer cycle, such as A to B and back to A, is refused by
  the same check but is untested. The cycle mutant was never run source-only, since the child runs
  built code; a stale build would make every process case test old code.
- The competing-process start is not synchronised, so nothing shows two contenders reaching the
  rename together. A contender that loses the rename itself may see `ENOTEMPTY` or `EEXIST`, not
  the typed refusal; the test accepts both but does not show that branch. Same for the book.
- A malformed or other-domain record fails the schema parse with an untyped error, as in the book
  domain, where `book-writer.ts` wraps it; a global gate must do the same. The module keeps its
  book name, and artifact recognition and cleanup remain book-only in `book-writer.ts`.
