# SPEC-0011 B2 — closed two-domain admission protocol: evidence and residuals (2026-12-26)

Local evidence for one bounded B2 unit of
[#1366](https://github.com/unicef/adt-studio/issues/1366). Base: `b76c6b280`. The checks
ran against the working tree on that base. It follows the
[book admission protocol module](spec-0011-b2-admission-protocol-2026-12-26.md).

## What changed

- **Types** (`packages/types/src/prompt-storage.ts`). `GlobalPromptWriterOwner` is strict
  and requires `format: "adt-global-prompt-owner-v1"` beside the book owner's `token`,
  `pid`, `host` and `linuxProcess`; it has no `coordinatedDatabases`.
  `GlobalPromptWriterReservation` is strict with format `adt-global-prompt-admission-v1`.
  `GlobalPromptBusyCode` is `GLOBAL_PROMPTS_BUSY`. The book schemas and the bytes the
  book writes are unchanged.
- **Why the owner has a format.** A book owner without the optional
  `coordinatedDatabases` has exactly the fields a format-less global owner would have, so
  omitting that field would not separate the domains. With the required literal, the
  strict book schema rejects a global owner (unknown key) and the global schema rejects a
  book owner (missing key), in both the owner file and the reservation record.
- **Protocol** (`packages/storage/src/book-admission-protocol.ts`). The existing bodies
  are wrapped, otherwise unchanged, in a non-exported `admissionProtocol` that is called
  exactly twice with literal lock name, format, schema parsers, error and three messages.
  The book instance is exported under its previous names; `globalPromptAdmission` is a
  frozen object using `.global-prompt-writer.json` and a new `GlobalPromptBusyError`.
  No caller can supply a name, format, schema, message or hook.
- **Unchanged.** `book-writer.ts`, the package barrel, `package.json` and
  `output-freshness.ts` have no diff against the base. `book-writer.ts` is still the only
  production importer, and nothing in production references the global instance, its
  error or its artifact name. The process proof predicates are unchanged and accept a
  global owner structurally.

## Checks

macOS Darwin 25.6.0, Node v22.23.2, Vitest `--maxWorkers=4`. `pnpm build` ran before the
tests that start child processes, and again after the mutants were reverted; the results
below are from after that rebuild.

| Check | Result |
|---|---|
| `pnpm build`, `pnpm typecheck` | passed |
| strict out-of-tree `tsc -p` over the protocol module, `book-writer.ts`, `prompt-storage.ts` and the test, rejecting unused locals and parameters | passed |
| `git diff --exit-code b76c6b280` for the four unchanged files above | empty |
| `book-admission-protocol.test.ts` | 59 passed (29 before) |
| that file with the 15 unedited affected suites of the previous record | 263 passed, 21 skipped, 0 failed |
| `packages/types` suites | 409 passed |

What the test file adds:

- **Both domains.** The recovery-authority, `markIssued`-ordering, release and stale-root
  cases run once per domain, and each refusal must be that domain's error and not the
  other's. The book refusal-message and error-identity cases are unedited.
- **Global refusals and publication.** The four exact `GLOBAL_PROMPTS_BUSY` texts, the
  error's name and code, exact owner and reservation bytes, and file and directory modes.
- **Isolation.** Each owner and reservation schema rejects the other domain's record.
  Each instance fails to read the other's owner or reservation placed under its own
  name, without asking the predicate, calling `markIssued` or changing a byte. Both
  domains hold reservations in one directory and release independently.
- **Processes.** Four child processes compete for the global root reservation through
  the built module: exactly one publishes it. After that holder is killed its evidence
  is byte-identical; a refusing predicate changes nothing and an approving one claims the
  single successor.
- **Boundary.** The export list, the two literal instantiations, absence from the barrel
  and `exports` map, and the production-reference scans.

## Mutation checks

Each mutant was applied alone to the protocol source, run against the test file plus
`book-writer.test.ts`, `book-writer-failures.test.ts`, `book-writer-recovery.test.ts` and
`database-admission.test.ts`, then reverted. "Source" means `dist` held the unmutated
build, so child processes ran unmutated code; "source and dist" means `tsc --build` ran
first, so they ran the mutant.

| Mutant | Run | Result |
|---|---|---|
| global instance given the book lock name | source; source and dist | killed, 21 tests in both runs |
| global instance throws `BookBusyError` | source | killed, 13 tests |
| global instance given the book reservation format | source | killed, 7 tests |
| chain-owner predicate check removed | source; source and dist | killed in both runs by 4 book and 5 global protocol tests and 6 pre-existing book tests |
| `markIssued` called after publication | source | killed by 2 tests in each domain; no pre-existing test failed |

## Not verified, and what this does not provide

- No Linux or Windows run; the 21 skipped cases are Linux-only. No full `pnpm test` and
  no `pnpm lint` (no Studio code changed).
- This is not a global writer gate, and no acceptance criterion is closed. The global
  instance has no recovery authority, registry, lease lifetime, token-checked release,
  root location or provisioning, residue cleanup, copy recovery, adapter, production
  caller or user guidance; its default refusal text is provisional. The tests supply
  authority through an injected predicate.
- A malformed or other-domain record fails the schema parse with an untyped error, as in
  the book domain, where `book-writer.ts` wraps it. A global gate must do the same.
- A contender that loses the rename itself may see `ENOTEMPTY` or `EEXIST` instead of the
  typed refusal; the process test accepts both. The same holds for the book mechanics.
- The module keeps the name `book-admission-protocol.ts`, since renaming it would change
  `book-writer.ts`. Artifact recognition and cleanup remain book-only in `book-writer.ts`.
