# SPEC-0011 B1 — prompt storage primitives: evidence and residuals (2026-12-21)

Local evidence for the bounded B1 unit of [#1366](https://github.com/unicef/adt-studio/issues/1366).
The governing text is SPEC-0011 at commit `6b78db760819ca06313362f625a6c7984c1d9f85`
(persistence, transition, delivery and acceptance-map documents). Those documents are
not present in this checkout, which is based on `develop` at `5ea3588d7`.

**Status: implemented, not executed.** The build, typecheck and test commands were
refused by the permission mode of the authoring session, so no command result exists
for this head. Every "expected" below is a reading of the code, not a run. Nothing here
is an acceptance claim for any AC.

## What B1 adds

| File | Content |
|---|---|
| `packages/types/src/prompt-storage.ts` | Zod schemas and inferred types, exported from the `@adt/types` index: target (book family / global candidate), candidate, root identity, revision, version metadata, namespace marker, selection record and pointer, read state, shipped-base provenance, error codes. |
| `packages/llm/src/prompt-store.ts` | Filesystem primitives: gate-free read, version listing, Save / create-variant, Restore, Use default, unresolved snapshot publication. |
| `packages/llm/src/__tests__/prompt-store.test.ts` | 14 tests on real temporary directories, tagged `AC-n:`. |

The module is inactive: it is not exported from `packages/llm/src/index.ts`, nothing in
production imports it, and no API route, client, migration or configuration changes.
`packages/storage/src/book-writer.ts` is untouched. No dependency was added. No archived
code from `737d3314..bb9e6420` or #644 was copied; the layout and code are new.

## Behavior covered by tests

| Tag | Test subject |
|---|---|
| AC-2 | First Save commits marker and selection together by directory rename; a fresh read returns the bytes; unrelated families stay legacy; a read-only bundled directory is byte-identical afterwards. |
| AC-5 | Missing revision → `PROMPT_REVISION_REQUIRED`; stale → `PROMPT_CONFLICT` carrying the current state; store tree unchanged. A legacy revision binds the caller's legacy-inputs digest and is invalidated by the first managed publication. Revisions bind the adapter-supplied root identity. |
| AC-6 (generation only) | Managed A→B→A yields generations 1, 3 and a different revision; the old A revision conflicts; Restore neither rewrites nor duplicates the version. |
| AC-7 | Identical Save is a no-op with no new file; Save of inherited-identical bytes creates nothing; `create-variant` with the same bytes materializes and selects; a retry creates no duplicate. |
| AC-8 (publication only) | A failure before the first commit leaves only staging residue and a valid legacy revision. A failure before pointer replacement leaves the old selection; the newer orphan version is never current. Missing or corrupt marker, pointer, record or version bytes → `PROMPT_STORE_CORRUPT`, never legacy. |
| AC-9 | Use default (book `inherit`, global `shipped-default`) and Restore retain every version with its saved-model label and known/unknown shipped-base provenance. |
| AC-10 | Invalid families, candidates, revisions, content and version ids are refused before any write. Two model ids with one path-safe key → `PROMPT_CANDIDATE_COLLISION`. A symlink at the store directory, namespace directory, `versions`, `selections` or a version file → `PROMPT_PATH_UNSAFE` with an empty outside directory (skipped on Windows). |
| AC-14 (state only) | An unresolved family reads its immutable snapshot, with `legacy-snapshot` origin and unknown provenance, until Save resolves it. |

## Commands to run before review

```bash
pnpm build
pnpm typecheck
pnpm exec vitest run --project packages packages/llm/src/__tests__/prompt-store.test.ts
pnpm exec vitest run --project packages packages/types packages/llm
```

Record the head, platform and results here once run. Test files are excluded from
`tsc --build`, so the test file is type-checked by nobody; only vitest executes it.

## Limitations of B1 itself

- **No concurrency safety.** A mutation re-reads the revision and then publishes. Only
  the caller's serialization separates the two. Mutations require
  `externallySerialized: true`; this is an acknowledgement, not a lock.
- **Root identity is supplied, not stored.** `rootId` enters every revision and is never
  written to the root or derived from its path. A byte copy presented under the same
  identity accepts the source's revisions (asserted by a test as the documented limit).
- **Symlink checks are not atomic.** Each path component is checked with `lstat` before
  use. A link swapped in between the check and the write is not detected. This matches
  the existing trusted-user boundary and is not hardened here.
- **Failed publications leave residue**: `.staging-*` directories, `current.json.*.tmp`
  files and unreferenced version/selection files. They are inert and never selected.
  Orphan versions do appear in `listPromptVersions`.
- **Durability is `fsync` of files and directories on POSIX**; directory sync is skipped
  on Windows. No power-loss test exists.
- **Diff size**: about 1,200 lines including this document, above the 1,000-line budget.

## B2 obligations (process, concurrency, recovery)

1. Cross-process writer gate per root, covering Save, Restore, Use default and migration,
   reusing the ownership semantics of `packages/storage/src/book-writer.ts`.
2. One winner among concurrent mutations and among competing reclaimers; a former
   owner's cleanup must not remove a successor's lock (AC-6 proper).
3. Ownership evidence and the recovery table: proven-dead automatic recovery,
   refusal for live, paused and unverifiable-live owners, copy-only for unknown or
   foreign ownership, and the terminal refusal on platforms without incarnation proof.
4. Reads, startup, stage and CLI runs stay gate-free under a stranded lock (AC-8 proper).
5. Residue cleanup that proves a file is unreferenced by any retained selection first.
6. Independent-process tests: two writers on one root, crash between version and
   pointer, crash between staging and rename, interrupted recovery.
7. Decide whether the check-then-rename of a first namespace needs a stronger primitive
   once two processes can race it, and whether symlink checks need hardening.

## C/D integration obligations

- **C (#1367)** defines `boundInputsDigest`: the captured legacy inputs while no
  namespace exists, and the inherited effective content afterwards. B1 only mixes it
  into the revision. C also owns the legacy read projection, the one resolver across
  book, global and bundled roots, and captured provenance.
- **C/D** supply a distinct root identity for every activated root, including a
  recovered global copy and an imported or duplicated book, so a root switch
  invalidates loaded revisions.
- **D (#1368)** maps `PROMPT_REVISION_REQUIRED` → 428 and `PROMPT_CONFLICT` → 409, adds
  routes and clients together, runs migration (including the decision that a family is
  unresolved), records shipped-base identity from a trusted manifest, and owns the
  HTTP-level M6 regression for the legacy `.versions/<name>` symlink.
- The layout name `.prompt-store` and the global namespace key
  `<family>__<modelKey>` are B1 choices that C readers must agree with before any
  write is activated.
