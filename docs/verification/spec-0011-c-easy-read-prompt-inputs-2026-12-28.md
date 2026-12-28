# SPEC-0011 C — Easy Read and API prompt read share one captured prompt input: evidence and residuals (2026-12-28)

Local evidence for one consumer-backed C unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
Base: `develop` `c67a749e7`. Since the earlier local base `3a200ccf9` it adds #1494 (activity Dock
labels), #1492 (#1206 Storyboard source-owner links) and #1495, the legacy-family projection
([evidence](spec-0011-c-legacy-family-projection-2026-12-27.md)) consumed here. A later `develop`
commit (#1498, Storyboard tests and docs) touches none of these files and was not merged in. It
applies [SPEC-0011](../specs/SPEC-0011-prompt-persistence.md) §Scope and precedence and §Production
resolution, and the
[transition contract](../specs/SPEC-0011-transition.md#d--rescue-consumption-and-active-book-migration)
("before D activation, C preserves the historical model-first compatibility path").

## What changed

- **One producer**, `captureTaskPromptInput` (`packages/llm/src/prompt-inputs.ts`, exported from
  `@adt/llm`).
  - It reuses `capturePromptSources`: a closure capture of the selected template and its literal
    includes.
  - It returns a deeply frozen `{ input, capture, content, engine }`. The engine is built from the
    capture, so rendering and `fingerprint` see only captured bytes.
  - The request is parsed with the Zod schema `CaptureTaskPromptInputRequest` before any
    filesystem access:
    - name pattern;
    - `task` restricted to `STEP_TASK_MODEL_TARGETS` config keys;
    - models normalized by `QualifiedModelId` (provider lower-cased, model part case-kept);
    - non-empty roots;
    - a strict precedence.

    An invalid request raises `PromptInputRequestError` (`PROMPT_INPUT_INVALID`, HTTP 400).
- **Record schema** `CapturedPromptInput` and `PromptPrecedence` (`packages/types/src/prompt-inputs.ts`)
  records:
  - the effective model and its source, and the precedence;
  - the namespace observation (state, `pr1-` store revision, generation, selection id);
  - the selection: kind, tier `book`/`prompts-dir`, logical source id, resolved name, version;
  - the read **revision** (`pi1-`);
  - content identity: `sha256` of the selected bytes and the capture's `closureDigest`;
  - book-root legacy evidence, `shippedBase: unknown`, and #1495's projection when the namespace
    was observed.
- **Read revision.** `pi1-` hashes, in order:
  - the precedence, the namespace identity, the task, the effective model and prompt model id;
  - the name and the selection;
  - the opaque identity of each capture root (a hash of canonical path, device and inode; never
    exposed);
  - the capture's closure digest.

  So each of these changes it:
  - a flat-file edit, or an edit to an included partial;
  - the same logical path and bytes under another root;
  - a same-byte new legacy version;
  - a managed A→B→A namespace selection.

  The content identity stays separate (`content`) and is what caching compares.
- **Effective model from the table.** `resolveTaskModel` (`packages/types/src/task-models.ts`)
  applies, in order:
  - the task's own model;
  - else `STEP_TASK_MODEL_TARGETS[...].inheritsFrom`, through the existing
    `resolveInheritedTaskModel`;
  - else the caller's default.

  `buildEasyReadConfig` uses it instead of a hard-coded Translation fallback. The values are the
  same: `easy_read` → `translation` → `default_model` → `DEFAULT_EASY_READ_MODEL_ID`.
- **Consumers** (`captureEasyReadPromptInput`, `packages/pipeline/src/easy-read.ts`):
  - Easy Read stage (`runEasyReadStep`): one capture, taken only when the step is enabled, just
    before the step starts. The model and `promptSignature` use its engine.
    - A disabled step reads no prompt and validates no prompt input. The previous code still
      fingerprinted the prompt from disk on a disabled run.
    - An explicit Easy Read-only run enables the step as before, so an invalid required input fails
      it.
  - Targeted `POST /books/:label/easy-read/regenerate`: same. The existing pre-publication
    revalidation reads through the same producer (unchanged comparison and 409).
  - `GET /books/:label/prompts/:name?task=easy_read`: opt-in and additive.
    - It loads the book config as runs do.
    - It returns the existing `{ name, resolvedName, content, source, modelId, version }`, computed
      from the capture, plus an `input` record.
    - Without `task`, the historical `?model=` reader is unchanged.
    - Other tasks, a mismatched prompt name, or `task` together with `model` return 400.
- **Errors.** `PromptInputUnavailableError` (`code: PROMPT_INPUT_UNAVAILABLE`) has reason
  `missing`, `unreadable` or `namespace-unavailable`.
  - It maps to 404 for `missing` and 409 for the others.
  - It is raised before any provider call.
  - An unreadable source is never treated as absent.
- **Capture plumbing** (`packages/llm/src/prompt.ts`). Two additions:
  - `familyRoots`: the roots allowed to supply the requested template itself. Includes still
    search every root, and the digest is unchanged when it is not narrowed.
  - `capturedRootIdentities`: an opaque hash per capture root.
- **#1495 module.** The logic is unchanged. Its header and dormancy test now name `prompt-inputs.ts`
  as the only importer.

- **Store read capability.** `prompt-inputs.ts` reaches the dormant B1 store only through
  `packages/llm/src/prompt-store-read.ts`. That one-line, read-only facade re-exports
  `readPromptNamespace` and nothing else. It is not in the package index or in any `package.json`
  export path.
  - Mutations (`savePromptVersion`, `restorePromptVersion`, `resetPromptSelection`,
    `publishUnresolvedSnapshot`), version listing and the store module namespace are not exposed
    to production consumers. The store module is loaded through the facade and has no top-level
    I/O; production holds only the `readPromptNamespace` binding.
  - The writer adapters and all production writes stay dormant.

## Compatibility boundary (before D)

Production passes `LEGACY_PROMPT_PRECEDENCE`: the historical model-first lookup over
`[book prompts, PROMPTS_DIR]`.

- Only the lookup that execution needs is captured: the task's effective model.
- It never reads `.prompt-store`. The namespace is recorded as `not-observed`, not absent.
- Book evidence is read back from that one capture:
  - a variant or base that resolved from the book is `present`;
  - a lookup that ran and resolved elsewhere is `absent`;
  - a lookup that never ran is `not-observed`. This covers the base a variant shadows, and the
    model lookup for the base prompt model.
- A shadowed base is therefore not read. Malformed, unreadable or with an invalid include, it no
  longer blocks a valid exact-model read or run. A consumer that does execute from that base still
  fails as before.
- The request schema is stricter than the config schema, which keeps `StepConfig.model` and
  `easy_read.prompt` as plain strings. An enabled step therefore now fails with
  `PROMPT_INPUT_INVALID` before any filesystem read in two cases:
  - a hand-written prompt name outside `[A-Za-z0-9_]{1,160}`. The prompt routes already refuse
    such names, and no shipped prompt uses one.
  - an effective model that is not a qualified model id. Enabled steps now reject these configured values at the prompt-input boundary.
- An empty own model (`easy_read.model: ""`) now inherits, like `resolveInheritedTaskModel`, where
  the old chain passed `""` to the provider.

`namespace` precedence is C's read capability. It is reachable only by an explicit parameter.

1. It first runs a gate-free `readPromptNamespace` of the committed state.
2. **Family still `legacy`:** execution is the legacy capture above.
   - A separate, isolated book-only observation of the model edit and base feeds #1495's
     projection. An unreadable source there is `unavailable`, never absent, and never blocks
     execution.
3. **Family initialized:** the committed selection decides and no legacy discovery runs.
   - An unused deleted or unreadable legacy main cannot block it.
   - A selected version, or an unresolved snapshot entry, is served at the book root's lookup path
     for the effective model, so it wins for every model.
   - **Synthetic limitation.** For a model other than the base prompt model, that path is the
     model *variant's*.
     - The resolution reports a variant-shaped `resolvedName`, and the `?task=` response a non-null
       `modelId`, even though `selection.kind` is `namespace-version`.
     - Include lookup puts `<root>/<model folder>/` before `<root>/`, as for a legacy book variant.
       It does not resolve as a model-independent family edit, whose nearest legacy analogue is
       the base edit.
     - Today no shipped model folder holds a partial, so the tested renders agree. A same-named
       partial in a model folder would make one family edit render differently per model.
     - The family-edit render contract (include precedence for a family edit) is not decided here.
       It depends on D's reader activation. This slice does not claim complete family-render
       acceptance.
   - `unresolved` uses the entry whose candidate equals the normalized effective model exactly
     (case kept), else a generic entry, else inherits. A wrong-model entry is never used.
   - `inherit` keeps the book root as a render root and suppresses only the book's copy of the
     family (`familyRoots: [PROMPTS_DIR]`). Book partials stay reachable, and static partials
     render as the legacy reader renders the global family. The global family's resolution is the
     legacy one, so a model variant there keeps its model-folder include order.
   - Recorded legacy evidence is `not-observed`. The projection is `initialized`.
4. The namespace is then read again, bound to the capture's digest. Its state, generation and
   selection id must be unchanged, else the result is `namespace-unavailable`.
   - A template reaching a render-time (dynamic) include target is refused as
     `namespace-unavailable`, because only whole-root capture could serve it.
   - Any store error is `namespace-unavailable`.

No write, migration, gate acquisition, root provisioning, default root, 428 or client change is made.

## Publication (unchanged guards)

The stage and targeted guards are unchanged. For an enabled step, the capture is taken after the
text catalog and before `readRunOutputs`.

- An edit after the run's catalog snapshot changes the catalog, so publication is refused: a stage
  `step-error`, or a 409 for the targeted route.
- The stage has one conservative window: between the prompt capture and the catalog snapshot.
  - The window is synchronous: no `await` falls between the two. An in-process edit (an API Save,
    another stage) therefore cannot land in it; only an edit by an external process can.
  - An edit landing there is already in the snapshot, so the publication comparison passes.
  - The published entries carry the captured prompt's fingerprint, while the catalog derives the
    edited one. The entries therefore show as stale.
  - They are never shown as current for the edited prompt.
  - Before this slice, the same window was worse. The fingerprint was taken there, but rendering
    read the disk later, so output could be generated with edited bytes under the old signature.
- The targeted route revalidates against a fresh capture, so it has no such window.

## Verification (local macOS, Node 22.23.2, pnpm 10.32.1, Vitest 4.1.9), on `c67a749e7`

- `pnpm install --frozen-lockfile --offline` — exit 0.
- `tsc --build packages/types packages/llm packages/storage packages/pipeline apps/api` — exit 0.
- `pnpm typecheck` — exit 0.
- Strict no-emit compile of the new and changed test files — exit 0.
- `apps/api/src/routes/easy-read-prompt-inputs.integration.test.ts`: 9 cases with stubbed `fetch`,
  `ollama:` models and temp books.
  - Translation-only parity across the API read, stage transport and targeted transport.
  - Task/default divergence.
  - Admitted stage and targeted runs render captured bytes after a mid-run edit; publication is
    refused; the next admission sends the edit.
  - A stranded `.global-prompt-writer.json` plus a committed book namespace change nothing, and the
    prompt and book trees are byte-identical afterwards.
  - A non-regular required book prompt fails all three entry points with zero transport calls.
  - An unreadable shadowed book base blocks neither the read nor either run of a valid book
    exact-model variant. Transport sends that variant with the task model.
  - The API read revision changes on a flat-file byte edit with an unchanged selection, and no
    host path appears in the response.
  - A disabled Easy Read step whose inherited model (`translation.model: "openai:my deploy"`) is
    accepted by `AppConfig` but rejected by the request schema:
    - in an ordinary `easy-read`→`translate` run, the text catalog completes, the step skips, there
      is no Easy Read stage error, and no provider call is made;
    - an explicit Easy Read-only run fails it as `stage-error` before `step-start`, with no
      provider call and no output.

    With the capture back at its previous position (before the enabled check), this case fails:
    exit 1, no `step-skip`.
  - The Easy Read-only boundary.
- `packages/llm/src/__tests__/prompt-inputs.test.ts`: 19 cases.
  - Legacy precedence:
    - selection with no namespace read and a `not-observed` shadowed base;
    - frozen versus fresh;
    - the revision binds a flat-file edit, an included-partial edit, another root with identical
      bytes, and a same-byte new version;
    - a malformed or unreadable shadowed base does not block, while the base consumer still fails;
    - unreadable versus missing.
  - Validation: invalid name, task, model, base model, precedence, roots or extra keys are
    rejected with zero `fs` calls (spied); model normalization; an inherited model source.
  - Namespace precedence:
    - legacy-state projection, and unavailable base evidence that does not block;
    - selected version for three models;
    - selected and unresolved readable with a deleted or unreadable unused legacy main;
    - inherit suppresses only the (unreadable) book family and keeps a book-only partial;
    - static partials for selected, unresolved and inherit equal the legacy renders;
    - unresolved exact, case-kept matching, with wrong-model entries unused;
    - revision change across A→B→A;
    - corrupt namespace;
    - no writes.
- Focused runs before the disabled-stage correction:
  - packages — 7 files, 138 tests, exit 0: `prompt-inputs`, `legacy-family-projection`,
    `prompt-capture`, `prompt-store`, pipeline `easy-read` and `generation-config`, types
    `task-model-pins`.
  - API — 6 files, 146 tests, exit 0: the new integration file, `easy-read`,
    `output-entrypoints.integration`, `prompts`, `task-models` and the whole
    `stage-runner.test.ts`.
- After the disabled-stage correction: integration plus `stage-runner.test.ts` — 2 files, 68 tests, exit 0; `tsc --build apps/api`, workspace `pnpm typecheck` and strict test compilation also exit 0. The 138 package tests above remain applicable because package source was unchanged.
- First revision of this slice: five mutations (M1–M5), each logged as failing its intended
  assertion. The diffs of M1–M4 are retained locally.
  - M5's diff file is empty: the mutated file was still untracked, so `git diff` recorded nothing.
    Only its log shows that it was applied and detected.
  - No mutation was re-run after the correction rounds, so mutation evidence covers the first
    revision only.

Failed attempts are kept in the local log:
- two adapter fixtures published an unresolved snapshot into an already initialized namespace,
  which the store refuses;
- one fixture saved identical bytes twice, which commits no new selection;
- one build missed `familyRoots` in the context-capture view (TS2741).

All were fixed in the tests or the source and re-run.

Not run: the full test suite; lint (no Studio change); packaged, platform or browser checks; any
paid provider or real book.

## CI correction (PR #1501, run 52315887074)

**Failure.** The CI test job failed one test (11,659 passed, 5 skipped):
`packages/storage/src/__tests__/book-prompt-writer.test.ts` › "stays dormant". It expected `[]`
and got `["packages/llm/src/prompt-inputs.ts"]`.
- The consumer imported `readPromptNamespace` directly from `./prompt-store.js`, the full store
  module, which also exports every mutation. The blanket dormant-store rule correctly refused it.
- Reproduced locally before any change: the same assertion, exit 1.

**Fix.** It retains writer dormancy and pins the read edge:
- The consumer imports the read-only facade described under *Store read capability* instead of the
  store module.
- The dormancy rule now names the one capability exactly: file `packages/llm/src/prompt-inputs.ts`,
  statement `import { readPromptNamespace } from "./prompt-store-read.js"`, once. Any other store
  reference in that file, and any store or facade reference in any other production source, is
  refused. This covers static, namespace, renamed, dynamic and `require` imports, re-exports, and
  the `@adt/llm/internal/prompt-store` subpath.
- The existing writer rule is kept, and the dormant adapters remain the only exemptions.
- New tests pin:
  - the facade's single re-export;
  - the unchanged `@adt/llm` export map;
  - an index with no store reference;
  - the capability's single holder.
- Nineteen negative fixtures run against the rule: writes, wider or dynamic access, re-exports and
  barrels from the consumer and from other sources. A positive control is the exact capability with
  a `.prompt-store` comment.
- In addition, a real forbidden import was temporarily added to the actual tree, then the file was
  restored byte-identical. The dormancy test failed (exit 1) in each case:
  - a write import added to `prompt-inputs.ts`;
  - a dynamic facade import added to `prompt-inputs.ts`;
  - an internal-subpath import added to `packages/pipeline/src/easy-read.ts`.

**Checks after the fix** (local, on `c67a749e7` + `72aa5e3be` + the fix):

| Command | Result |
|---|---|
| `tsc --build packages/types packages/llm packages/storage packages/pipeline apps/api` | exit 0 |
| `pnpm typecheck` | exit 0 |
| Strict no-emit compile of the changed tests (the storage suite included) | exit 0 |
| Storage `book-prompt-writer`, `global-prompt-mutations`, `global-prompt-copy-inspection`; llm `prompt-store`, `prompt-inputs`, `legacy-family-projection` | 6 files, 162 tests, exit 0 |
| The API integration file | 9 tests, exit 0 |

Not run: the full suite.

## Residuals

C (#1367), still open:

- Studio delivery (C2). Studio still sends the client model: `EasyReadSettings` passes only
  `easy_read.model`. Its editor shows the base prompt for a Translation-only book until it reads
  `?task=easy_read`. The API contract exists and is tested, but no client change is made here.
- Every other consumer still builds its own disk engine:
  - other stages, targeted routes and agents;
  - the three image prompts;
  - setup;
  - the CLI DAG and bounded Sectioning (C4);
  - catalog, speech and consent fingerprints (C5).

  The catalog's own prompt read is therefore not yet the captured input. That is the stage window
  described above.
- Shipped provenance remains `unknown`: there is no trusted shipped-identity manifest, and
  `prompts-dir` cannot tell a global override from a shipped default. Root identity is an opaque
  physical identity used only inside the revision. It is not a durable or portable root id.
- Namespace mode:
  - Each read is two namespace reads around one capture. A change between them is detected
    (generation and selection id) and refused, not retried.
  - Dynamic includes are refused.
- Legacy unrecorded external A→B→A, of a flat file or pointer-less history with identical bytes, is
  not detectable (spec). Pointer-less legacy history uses the existing capture's latest-file rule.

D (#1368): materialization, migration, consent translation, writes, activation, roots and clients.
Platform gates are separate. No AC is closed. The tests are tagged AC-3/4/12 preparation.
