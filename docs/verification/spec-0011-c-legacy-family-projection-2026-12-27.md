# SPEC-0011 C — dormant legacy book-family selection projection: evidence and residuals (2026-12-27)

Local evidence for one bounded C unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
It implements the read projection named in the
[transition contract](../specs/SPEC-0011-transition.md#d--rescue-consumption-and-active-book-migration)
and [SPEC-0011 state semantics](../specs/SPEC-0011-prompt-persistence.md) ("C implements the read
projection and D activates it"). That approved rule supersedes the model-first wording in the
original #1367 issue body.

- **Base:** `develop` at `3a200ccf9`. The source and test blobs validated here are identified in the publication commit.
- **Unchanged:** the legacy reader and capture (`packages/llm/src/prompt.ts`), the scoped readers,
  B1 store, B2 writers and gates, `STEP_TASK_MODEL_TARGETS`, every production caller, and the scope
  of #1397, #1456–#1458 and #665. Production keeps the historical model-first compatibility path.

## What changed

- **Schemas** in `packages/types/src/prompt-storage.ts`: `LegacyFamilyProjectionInput`,
  `LegacyFamilyProjection` and their parts (`PromptLegacyObservation`, `PromptLegacyConsumer`,
  `PromptLegacyNamespaceObservation`, `PromptLegacySourceId`, selections). They reuse
  `PromptNamespaceState`, `PromptStoreErrorCode`, `PromptCandidate`, `PromptModelId`,
  `PromptFamilyName`, `PromptSha256` and `PROMPT_SNAPSHOT_MAX_ENTRIES`; no parallel type.
- **Private module** `packages/llm/src/legacy-family-projection.ts`: one pure function,
  `projectLegacyFamilySelection`. It is in neither the package index nor the exports map, and has no
  production importer (pinned by test). It imports only `@adt/types`.
- **Tests** `packages/llm/src/__tests__/legacy-family-projection.test.ts` (11 cases).

## Contract

Input is one book family's frozen observations: the namespace read (`PromptNamespaceState`, or the
store error code as `unreadable`); each consuming task with its effective model, already resolved
upstream from `STEP_TASK_MODEL_TARGETS` and the operation's config snapshot; and, over the book root
alone, the supported legacy reader's result for each consumer model and for the base family:
`present` (source identity + SHA-256), `absent` or `unavailable`. The producing adapter must report invalid or unreadable saved content as `unavailable`, never as absent or a valid edit.

1. `unreadable` namespace ⇒ `unavailable`; a committed `materialized`/`unresolved` namespace ⇒
   `initialized` (the namespace is authoritative; a later model switch reactivates nothing).
2. Per consumer: its model edit, else the base edit, else inherit. A consulted `unavailable`
   observation yields `unavailable`, never inherit. The base is not consulted when the model edit
   exists, as in the legacy reader.
3. A single distinct selection by **source identity**, never by bytes ⇒ `selected`/`common`.
4. Otherwise a base edit ⇒ `selected`/`base-edit`; otherwise `unresolved`, with one snapshot entry
   per model candidate that selects an edit. Inheriting consumers have no snapshot entry.
5. Malformed, duplicate or incomplete input (duplicate task or model, a missing or unused model
   observation, one source with two digests or used as both base and model edit) throws a
   `ZodError`: an adapter defect, not a state.

Every applicable result lists `perConsumer` selections, sorted. Coverage is only the supplied
consumers; this is evidence for a later consent comparison, not a consent-equivalence claim. The
function reads no filesystem, configuration, environment, clock or randomness, does not mutate its
input, and returns a deeply frozen, input-order-independent result.

## Verification (exact commands, local macOS, Node 22.23.2, pnpm 10.32.1, TypeScript 5.9.3, Vitest 4.1.9)

- `pnpm install --frozen-lockfile --offline` — exit 0.
- `tsc --build packages/llm` (builds `packages/types` by reference) — exit 0.
- `vitest run` on the new suite plus `prompt-store.test.ts` and `book-prompt-reader.test.ts` —
  3 files, 53 tests passed, exit 0.
- Strict `tsc -p` over the new test and module (root strict settings) — exit 0.
- Five source mutations (bytes decide the winner, unavailable treated as absent, base fallback
  removed, initialized namespace projected, consumer order unsorted) each fail at least one test.

Earlier attempts: package-level build commands failed because those packages have no build script; a test invocation used the wrong working directory; strict test compilation initially failed on a test-helper type and passed after correction. The first bytes-winner mutation was not applied, then retried literally and detected. Mutation diffs were not retained, so the mutation log alone does not establish their exact edits.

Not run: the full test suite, `pnpm typecheck` across the monorepo, lint, any platform, packaged,
browser or provider check. No real book was used.

## Residuals (owned elsewhere)

- C (#1367) owns the book-root-only read adapter that produces and binds these observations to the frozen input/revision. Existing private lookup functions cannot yet expose a shadowed base through the public resolver.
- D (#1368) owns mapping validated observations to atomic materialization, retaining off-model legacy history, mixed-version detection and activation; consent-equivalence integration spans C/D.
- The edit-only unresolved snapshot omits inheriting consumers. Integration must retain `perConsumer` coverage and capture inherited effective sources/bytes separately; this is not a complete persisted compatibility snapshot or consent proof. Source identities and digests must remain bound to the captured bytes and revision by the adapter.
- Pointer-less legacy listings remain `unavailable` through the scoped reader until its separate
  listing decision; the projection does not convert them.
- No AC is closed. Tests are tagged as AC-3/AC-12/AC-14 preparation.

Later (2026-12-28): the Easy Read prompt-input slice imports this module from `prompt-inputs.ts`, only under explicit `namespace` precedence; production still never calls it. See [its evidence](spec-0011-c-easy-read-prompt-inputs-2026-12-28.md).
