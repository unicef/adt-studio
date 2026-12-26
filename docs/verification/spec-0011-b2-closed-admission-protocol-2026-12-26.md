# SPEC-0011 B2 — closed two-domain admission protocol: evidence and residuals (2026-12-26)

Local evidence for one bounded B2 unit of
[#1366](https://github.com/unicef/adt-studio/issues/1366). Base: `b76c6b280`. It follows
the [book admission protocol module](spec-0011-b2-admission-protocol-2026-12-26.md).

Production and test sources are those of commit `51b812504`, and the receipted checks
below ran on exactly that tree. This revision of the record changes documentation only,
so the commit that carries it has a different hash that cannot be stated here; verify
that it leaves `packages/` identical to `51b812504`.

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
- **What is and is not configurable.** No caller can add a domain or supply a lock
  name, format, schema, error or message. The two per-call callbacks that already
  existed remain parameters of `reserveAdmission` in both domains: `recoverable`, the
  caller's recovery authority, and `markIssued`.
- **Exports.** The `@adt/storage` barrel and `package.json` are unchanged, so nothing new
  is reachable from that package. The `@adt/types` barrel file is also unchanged, but it
  re-exports `prompt-storage.ts` wholesale, so the three new schemas are public exports
  of `@adt/types`.
- **Unchanged.** `book-writer.ts` and `output-freshness.ts` have no diff against the
  base. `book-writer.ts` is still the only production importer of the protocol module,
  and nothing in production references the global instance, its error or its artifact
  name. The process proof predicates are unchanged and accept a global owner
  structurally.

## Checks

macOS Darwin 25.6.0, Node v22.23.2, Vitest `--maxWorkers=4`.

Receipted on `51b812504` with a clean tree, in this order. Hashes are `git hash-object`
blob ids.

| Check | Result |
|---|---|
| `tsc --build --force` | exit 0; protocol source `1ed4af80`, built `dist/book-admission-protocol.js` `0110a91a` |
| the five mutants below | see [Mutation checks](#mutation-checks) |
| source restored, `git diff --exit-code` | empty; source `1ed4af80` |
| `tsc --build` | exit 0; built module `0110a91a` again |
| strict `tsc -p` (configuration below) | exit 0, no output |
| `git diff --exit-code b76c6b280 51b812504` for `book-writer.ts`, storage `index.ts`, storage `package.json`, `output-freshness.ts` and types `index.ts` | exit 0, empty |
| `book-admission-protocol.test.ts` | 59 passed, 0 failed, 0 skipped (29 at the base); built module `0110a91a` after the run |

The strict check used a configuration file outside the package projects, which exclude
tests. It extends the root `tsconfig.json` and sets `composite: false`,
`incremental: false`, `noEmit: true`, `noUnusedLocals: true`,
`noUnusedParameters: true`, `types: ["node"]`, an empty `include`, and `files` listing
`book-admission-protocol.ts`, `book-writer.ts`, the test file and `prompt-storage.ts`.

Run earlier on the working tree that was then committed as `51b812504`, and not repeated
in the receipted pass:

| Check | Result |
|---|---|
| `pnpm build`, `pnpm typecheck` | passed |
| the test file with the 15 unedited affected suites of the previous record | 263 passed, 21 skipped, 0 failed |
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
- **Processes.** Four child processes are started together against the built module and
  each tries to publish the global root reservation: exactly one does. After that holder
  is killed its evidence is byte-identical; a refusing predicate changes nothing and an
  approving one claims the single successor. The start is not synchronised, so nothing
  shows that two contenders reached the rename at the same moment.
- **Boundary.** The export list, the two literal instantiations, absence from the
  storage barrel and `exports` map, and the production-reference scans.

## Mutation checks

Each mutant was applied alone to the protocol source and run against the test file plus
`book-writer.test.ts`, `book-writer-failures.test.ts`, `book-writer-recovery.test.ts` and
`database-admission.test.ts` (152 tests, 16 of them Linux-only skips). Counts are read
from the Vitest JSON report of each run.

- **Source-only.** The built module's hash was `0110a91a` immediately before and after
  every run, so child processes ran unmutated code.
- **Source and dist** (mutants 1 and 4 only). `tsc --build` ran with the mutant applied;
  the built module's hash changed and its text was checked for the mutation before the
  run. Afterwards the source was restored and rebuilt, and the hash was `0110a91a`
  again before the next mutant.
- After each mutant `git diff --exit-code` was empty and the source hash was `1ed4af80`.

| Mutant | Run | Failed | Book-domain protocol cases | Global, isolation, process and boundary cases | Other four suites |
|---|---|---:|---:|---:|---:|
| 1. global instance given the book lock name | source-only | 21 | 0 | 21 | 0 |
| | source and dist (`7cd2bbaa`) | 21, the same tests | 0 | 21 | 0 |
| 2. global instance throws `BookBusyError` | source-only | 13 | 0 | 13 | 0 |
| 3. global instance given the book reservation format | source-only | 7 | 0 | 7 | 0 |
| 4. chain-owner predicate check removed | source-only | 15 | 4 | 5 | 6 |
| | source and dist (`fbb97fc6`) | 15, the same tests | 4 | 5 | 6 |
| 5. `markIssued` called after publication | source-only | 4 | 2 | 2 | 0 |

The book-domain protocol cases have the assertions they had at the base. The six
failures in the other suites under mutant 4 are in `book-writer-recovery.test.ts` (4),
`book-writer-failures.test.ts` (1) and `book-writer.test.ts` (1).

This table replaces the one in the first revision of this record. In that pass the
state of `dist` was not recorded before each run, so its source and dist labels and its
process-test attributions could not be proven and are withdrawn. The failure counts
happen to be the same. The process case fails under mutants 1 to 4 in both kinds of run;
which side of the process boundary produced each failure was not analysed.

## Size exception requested

With this revision the change is 1,143 raw added and removed lines against the base
(1,077 at `51b812504`), over the roughly 1,000-line review budget, and 727 ignoring
whitespace. An exception is requested, not assumed. The excess comes from applying the same cases to both domains:

- the test file is +453/−171 raw and +331/−49 ignoring whitespace, because the shared
  cases moved one indentation level into a per-domain suite;
- the protocol module is +184/−128 raw and +98/−42 ignoring whitespace, for the same
  reason;
- this record is 160 lines, 64 of them added by the evidence corrections.

Splitting the global cases from the protocol change would leave the second domain
unpinned, so the tests are kept together with it.

## Not verified, and what this does not provide

- No Linux or Windows run; the Linux-only cases were skipped. No full `pnpm test` and no
  `pnpm lint` (no Studio code changed).
- This is not a global writer gate, and no acceptance criterion is closed. The global
  instance has no recovery authority, registry, lease lifetime, token-checked release,
  root location or provisioning, residue cleanup, copy recovery, adapter, production
  caller or user guidance; its default refusal text is provisional. The tests supply
  authority through an injected predicate.
- A malformed or other-domain record fails the schema parse with an untyped error, as in
  the book domain, where `book-writer.ts` wraps it. A global gate must do the same.
- A contender that loses the rename itself may see `ENOTEMPTY` or `EEXIST` instead of the
  typed refusal. The process test accepts both but does not show that branch running.
  The same holds for the book mechanics.
- The module keeps the name `book-admission-protocol.ts`, since renaming it would change
  `book-writer.ts`. Artifact recognition and cleanup remain book-only in `book-writer.ts`.
