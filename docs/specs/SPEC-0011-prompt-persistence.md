---
id: SPEC-0011
title: Explicit prompt scope and durable prompt persistence
status: in-review
owner: "@ksokolovic"
approvers: []
decision_review:
  reviewer: "@rechkunov"
  date: 2026-12-12
  source: "https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313530054"
  decisions: [D1, D2, D3, D4]
  outcome: agreed-subject-to-additions
  final_approval: pending-re-review
windows_acceptance_executor: "@gbergengruen"
issues: ["#629"]
prs: ["#887"]
adr: "docs/DECISIONS.md#027-prompt-overrides-use-writable-roots-and-versioned-selections"
created: 2026-09-22
updated: 2026-12-13
---

## Decision under review

The prompt editor shows both where the effective prompt comes from and where Save will write. Saved overrides are immutable, versioned files in a writable book or global override directory; bundled application prompts remain read-only. Save, reset and version selection have one conflict-safe persistence contract, and every production caller resolves the same effective template.

This is the spec-only review in [#887](https://github.com/unicef/adt-studio/pull/887). [#629](https://github.com/unicef/adt-studio/issues/629) remains the user-facing delivery issue. Owner: **@ksokolovic**. Review and coordination: **@rechkunov**. Approval records remain separate from delivery ownership.

### Current integration basis

Use current `develop`, inspected at `01fbc374f4dbbedf998c4034d9caefa1cec93f9a`. [#879 / SPEC-0001](https://github.com/unicef/adt-studio/pull/879), [#880 / SPEC-0002](https://github.com/unicef/adt-studio/pull/880) and [#884 / SPEC-0003](https://github.com/unicef/adt-studio/pull/884) have merged. Preserve their current scope, protection and publication contracts; merged code is not blanket approval of new behavior. SPEC-0001's recorded integration/acceptance limits remain unchanged.

[#886](https://github.com/unicef/adt-studio/pull/886) is not a prerequisite for durable prompt persistence. Do not import its old full-resume implementation or broaden Storyboard/source-generator regeneration. Freshness work extends existing catalog/input comparison; it does not create another invalidation engine.

### Problem and reusable evidence

[Rechkunov's 12 December review](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313182339) reproduced a global Save failure on current `develop` with read-only bundled prompts (`EACCES` creating `PROMPTS_DIR/.versions`). The historical #887 implementation saved to writable storage but had a P1 recovery defect: a stranded prompt writer lock stopped API startup and ordinary prompt reads. Its passing tests/CI do not establish current integration or recovery acceptance.

The September range `737d3314..bb9e6420` contains the reusable persistence/editor work, including all four #644 commits with attribution. [The delivery record](SPEC-0011-delivery.md) preserves exact heads, attribution, review findings and the split. #644 is superseded; its separate merge is unnecessary. The original issue requires both reliable storage and visible scope/destination/dirty state, so a storage-only slice cannot close #629.

This changes storage and cross-package contracts and belongs in the spec lane under [SDD §3](../SPEC_DRIVEN_DEVELOPMENT.md#3-choosing-a-lane).

## Goals

- Make source, destination, dirty state and save outcome unambiguous.
- Survive app/browser restart and supported desktop/container packaging without writing bundled resources.
- Retain every saved version through reset and restore, and reject conflicting edits rather than overwriting them.
- Make editor preview, API generation, agents and CLI consume the same selected prompt content.

## Non-goals

- A prompt database, new role/permission system, cloud synchronization or a persistent session-only prompt mode.
- Changing prompt output schemas, tuning prompt quality or rewriting provider/model discovery.
- Replacing user-edited render templates, StyleGuide storage or unrelated editor implementations.
- Automatic paid regeneration after Save, or guaranteeing identical behavior on a machine with different global settings.

## Proposed design

### Options

| Option | Relative cost | Decision |
|---|---|---|
| Add labels to current writes in the bundled directory | Small | Insufficient for packaged read-only resources and reset history. |
| Writable override roots plus immutable files and shared resolution | Moderate cross-layer integration | Recommended; extends the current storage model. |
| Database-backed prompt service | Large migration and duplicate source-of-truth risk | Rejected for this issue. |

### Scope and precedence

Only two save scopes exist: **This book** and **Global overrides**. Bundled defaults are a read-only source. An unsaved buffer is labeled **Unsaved changes**, not presented as a third persisted scope. A book editor always saves to that book; changing a global prompt requires the explicit global settings surface.

**Selected model means the effective model the task actually runs with**, not simply the book's `default_model` or the prompt family's base model. Use the task's model (for example `page_sectioning.model`) after normal configuration resolution, including configured task-to-task inheritance before `default_model`. Derive inheritance and associated prompts from `STEP_TASK_MODEL_TARGETS` in `packages/types/src/task-models.ts` (`inheritsFrom` and `extraPrompts`), not a parallel list. Easy Read and core TTS inherit Translation; Image Cropping inherits Image Meaningfulness. A prompt without its own model picker inherits its owning task's model: Sectioning owns `page_sectioning_refinement`, `html_edit` and `html_edit_verify`. Global prompt settings may explicitly select a model candidate, but a step's editor preview and Save destination must agree with that step's runtime model. Include a fixture where the task model differs from `default_model` and exercise the reviewer prompt without a separate picker, plus Easy Read with only the Translation model configured.

Use these roots for an effective prompt of a selected model: book overrides, writable global overrides, bundled prompts. Preserve the current model-specific-first contract: search that ordered root set for the requested model variant, then search it for the generic template if no variant resolves. Therefore a bundled model-specific variant can outrank a book's generic prompt. Show the resolved variant/source. When an existing generic book/global override is shadowed, explain that the selected model uses a variant and provide a route to edit that variant. Do not imply that a generic edit affects every model. Preserve the current [model-variant contract](../MODEL_PROMPT_VARIANTS.md), including shipped Sol/Luna variants and the current built-in model-owner table.

Within a root and candidate name, an explicit selected immutable version wins over the compatible legacy flat-file form. Book reset skips that book candidate and inherits from lower roots. Global reset selects the shipped default for that candidate, bypassing migrated/global version history. Reset is scoped to the selected base/model candidate, not every model variant. Once all model candidates are absent, apply generic fallback consistently.

| Storage target | Proposed location |
|---|---|
| Book override | `<book>/prompts/`, including immutable versions and selection metadata. |
| Server/CLI global override | `PROMPT_OVERRIDES_DIR`, default `<BOOKS_DIR>/.adt-studio/prompt-overrides`. |
| Desktop global override | Writable Electron application user-data path supplied by the desktop host. |
| Bundled defaults | Existing `PROMPTS_DIR`, never mutated by editor saves. |

Global overrides are application settings, not book-specific content. Book overrides, the prompts actually used in call logs, and book run provenance stay within the book. Moving an archive preserves its book overrides; different host-global defaults are reported as changed effective inputs, not silently declared reproducible.

The deployment adapter resolves filesystem roots; pure prompt functions receive those roots as parameters. Pipeline/LLM packages must not import the API service to discover them. Shared schemas belong in `@adt/types`, and Studio uses HTTP only for persistence/resolution.

### Read and mutation contracts

Read responses include requested name/model, resolved candidate, content, source (`book`, `global`, `bundled`), save target, version if applicable, a logical destination path and an opaque revision. Keep physical host paths out of ordinary UI unless an explicit diagnostic needs them.

The revision covers the owning root selection, selected candidate, effective content and inheritance/selection state, so a changed inherited template or a reset-to-default conflicts with an older editor even if the filename is unchanged. It must also distinguish an A→B→A selection sequence when mutation ordering matters; a content-only hash is insufficient as a write concurrency token.

Save, reset and selecting an old version all supply the revision read by the client. A missing revision returns `428` with a structured precondition error; a mismatch returns `409 PROMPT_CONFLICT` with the current readable state. Do not let a caller bypass protection by omitting the field. This is a deliberate tightening of PR #644 and requires coordinated client migration before enforcement.

Under a per-target writer gate, re-read and compare the revision, validate input, then publish exactly one selection. Concurrent requests with the same revision have one winner; others conflict. The gate covers reset and restore as well as Save, including supported processes sharing a root. An ordinary Save with a current revision that changes neither effective bytes nor the requested selection/materialization state is a no-op. Explicitly creating a missing model variant changes that state even when its bytes equal the inherited generic prompt; it must create and select the variant. A retry after an ambiguous network outcome first re-reads the state; it does not blindly create another version.

**Create prompt files** for a new model is an explicit create-variant operation, not an ordinary identical-content Save. For each missing prompt, read the **target variant's** current revision (including its absent/inherited state), then submit that revision with the copied generic bytes and explicit creation intent. Never reuse the generic source revision or bypass 428/409. The mutation must materialize the target variant, so later generic changes do not silently change that copy.

The copy loop is a sequence of independently atomic mutations, not an all-or-nothing batch. Stop on the first failed or ambiguous response: retain the model registration and every successfully selected variant/history; a rejected mutation leaves its target's prior selection unchanged, and unattempted targets remain untouched. Report created/skipped/failed/remaining results, with an unresolved response shown as unknown until reconciled, not falsely reported as a failed write. Do not announce full success or roll back successful copies. Refresh target states before retry; skip variants now present and retry only still-missing ones with newly read target revisions. A concurrent target creation/edit conflicts rather than being overwritten. Reconcile an ambiguous response by reading the target before retrying, preserving newer content and avoiding duplicate versions. Cover partial failure, same-byte materialization, concurrent creation and ambiguous success in AC-5/7/11 tests.

Validate names, model/candidate identity, book labels, content and version selections using Zod and existing path-containment rules. A client cannot choose a filesystem root or arbitrary version path. Unsupported/missing prompts return a clear error. Preserve the current trusted-user permission boundary; this task does not grant global-edit access to new roles or add role management.

### Durable publication, reset and history

Create a new immutable version with exclusive creation, then atomically publish the selection pointer in the same directory. Report success only after the durable version and selection are readable through the normal resolver. Failure before pointer publication leaves the old selection active. Unselected orphan version files must not become current just because they sort latest.

A corrupt/missing selection in the new format is an explicit recoverable error, not license to silently choose arbitrary content. Legacy “latest file” discovery is allowed only during the documented migration of a previously pointer-less legacy directory; materialize a validated initial selection before new-format writes begin.

Reset publishes an inherit/default selection while retaining all saved bytes. Selecting an older version records a new selection revision; it does not rewrite that version. A later return to an earlier version remains possible after reset. Temporary files and migration artifacts may be cleaned, but only when they are not referenced by any retained selection/history record.

### Startup, reads and writer recovery

A stranded prompt lock must not stop application startup or reads of valid committed prompts. Read/list operations do not run migrations or acquire a mutation gate. If migration/editing is unavailable, expose a scoped, translated reason and next action; keep unaffected books, saved content, Preview and export usable. Never silently substitute bundled defaults for corrupt or unreadable saved selections.

Serialize mutations across supported local processes sharing a writable root. Record a unique ownership token and enough host/process identity to prove a dead owner where supported; PID alone or elapsed time is not proof. A live/paused writer, permission-denied probe, ambiguous PID reuse, unknown host or container namespace must not be guessed away. Two recovery attempts have at most one winner; a former owner's cleanup cannot remove a successor's lock. Preserve ownership evidence and prompt history through interrupted recovery.

Recover proven-dead ownership automatically. For legacy or unprovable ownership, provide an in-app recovery path that preserves the original root/history, refuses a known live writer and revalidates before enabling edits. An explicit copy/recovery into a fresh writable location may be used when in-place recovery cannot be proven safe. A user must not have to delete a hidden directory to reopen the application. Recovery cannot silently claim a copied snapshot is current or discard a newer selection. The global recovery entry is **Settings → Prompts**, in the scoped global-storage error panel, with **Recover global overrides** and **Retry** actions; it is available even when no book is open. This applies to desktop user-data globals and server/Docker configured globals. It is separate from Library's per-book **Recover a copy** action. Do not add an always-visible warning to healthy books.

The global action preserves the original root/history and ownership evidence, captures a validated copy of committed selections and their retained versions into a fresh writable location managed by the deployment adapter, and makes the recovered location active only after successful validation/publication of the application's durable root selection. Choosing Recover global overrides requests that copy and activation; no second generic confirmation is required. A failed copy, changed source snapshot, concurrent recovery or failed activation leaves the previous root selection intact. The UI reports that this is a recovered copy, not an unlock or overwrite of the original. A root switch invalidates loaded editor revisions. Other instances are not silently redirected or allowed to delete the old root. A known-live or unverifiable live PID is not overridden: explain how to close other instances/restart and retry. On macOS/Windows, PID reuse without incarnation proof follows this conservative path. No user edits an environment variable or deletes a hidden directory in this recovery flow; arbitrary network/cross-host activation is outside certified scope.

Use the applicable ownership/recovery semantics already present in `packages/storage/src/book-writer.ts`; avoid a separate weaker lock protocol or an unrelated wholesale storage refactor. Keep pure prompt resolution independent of API services. Shared-root network filesystems and unverifiable cross-host recovery are not certified by local-process tests.

Ordinary reads of immutable selections remain independent of writer admission. Generation spanning several calls and archive creation still require a coherent captured input set; remove migration-on-read without weakening snapshot or publication guarantees. A busy lock must not cause a five-second wait on every prompt GET.

**Stage and CLI runs use valid committed selections despite a stranded prompt lock.** The same rule applies to global and book prompt roots, ordinary stage runs and bounded-Sectioning CLI runs. Capture the operation's coherent committed prompt inputs without acquiring the prompt mutation gate or rerunning migration, then proceed with those captured bytes; the stranded lock alone is not a refusal condition. Existing book-writer admission and guarded output publication still apply. If the required committed selection is corrupt/unreadable, required legacy initialization cannot safely complete, or a coherent snapshot cannot be obtained, report that precise affected operation and recovery action before its provider calls; preserve prior output and keep unrelated work available. Never choose an orphan or silently switch to bundled defaults just to let the run proceed.

### Editor behavior

Before typing, show “Using: [source/variant]” and “Save to: [This book/Global overrides]”. Dirty state compares the draft to its loaded revision. Navigating away uses the existing unsaved-change guard. Saving disables duplicate submission but may allow continued typing: a response only clears dirty state for the exact draft sent, never for newer unsaved keystrokes.

On success, show the logical saved destination and refresh effective prompt and version history. Reload/restart must return the committed content. On write/permission/validation failure, keep the draft and dirty state, show the error and never show a success toast. On conflict, keep the draft, show the newer saved version and offer explicit reload/review/retry; no automatic merge or “last writer wins”. Reset/restore first resolve unsaved edits through the same guard.

Saving a prompt starts no pipeline call. Changed effective content changes consuming output input comparisons through SPEC-0001; unchanged effective content does not. During the explicitly bounded rollout, report that affected outputs need regeneration until their integration is complete; do not certify them as current or block usable saved output. Basic effective-root parity in existing freshness and consent readers must land before activating new global writes. In-flight operations retain their captured prompt bytes/hash; they cannot be labeled as generated with a newly saved prompt.

### Production resolution, caches and migration

Use one resolution algorithm for API reads, prompt preview, stage runs, targeted page edits, agent tools and both regular and bounded-Sectioning CLI/DAG calls. Include all three image prompts (`ai_image_generation`, `ai_image_edit`, `image_translation`), setup chat/recommendation, both easy-read engines, output-catalog/speech fingerprints and Sectioning replacement consent. Pre-book setup uses global + bundled roots; only an owned book contributes a book root. Include effective template content and relevant includes in the existing request/cache input, not merely a filename or selected version label. The log records what was actually rendered/sent using the existing inspectable-call mechanism. Keep selection revisions distinct from effective-content cache keys: a same-byte restore changes mutation/consent identity while permitting valid cache reuse. In-flight calls retain captured bytes and fingerprints, including static includes/layouts. Dynamic dependency proof remains bounded and explicit, never a broad block on unrelated or saved work. No global cache deletion is required.

Use a controlled startup migration for global legacy `.versions` and model-list metadata, and initialize each legacy/imported book when needed. Record successful initialization, expose scoped failures, and offer an explicit retry; do not perform migration on every read or assume a process-level flag covers books imported later. A busy migration must not terminate startup. Migration remains idempotent. Keep source files and all saved versions intact. Never overwrite a newer target selection. If a same-named version has different bytes, preserve both with unambiguous identity or stop and surface a migration conflict; file existence alone is not proof of equivalence. A failed migration cannot announce success or fall back to writing bundled resources. Hand-edited flat files remain readable compatibility inputs; do not guess which shipped-looking files are user edits and move them destructively.

Docker defaults must place global overrides on persistent writable storage; document custom mounts. Before slice D activates recovery, its design and tests must specify mounted-volume locations for both the recovered copy and durable root-selection record, plus precedence when an operator changes `PROMPT_OVERRIDES_DIR`. Container recreation with unchanged configuration must retain the recovered selection; changed-configuration behavior must be explicit and preserve prior roots/history. These implementation obligations are tracked in #1368 and reviewed before activation. Desktop uses its writable user-data root. `templates/` remains derived from the bundled prompt location as today; moving overrides must not move template lookup to a nonexistent sibling of the override directory.

## Impact map

| Area | Expected work / coordination |
|---|---|
| Types/LLM | Shared persistence and revision schemas; one variant/fallback/pointer resolver. |
| API + agents + pipeline | Root injection for all generation paths, guarded mutations, migration and error mapping. |
| Studio | Source/save-target/dirty UI, retained draft conflicts, history/reset controls, translations in all supported locales. |
| Desktop/Docker/CLI | Writable roots and persistence across restart; preserve template-root behavior. |
| PR #644 | Superseded; preserve attribution and carry all four reviewed gaps into the implementation tests. Closure does not close #629. |
| SPEC-0001 | Prompt-content changes are consumed as freshness inputs; this spec does not build a second invalidation engine. |

The proposed decision is recorded in [ADR 027](../DECISIONS.md#027-prompt-overrides-use-writable-roots-and-versioned-selections). Human ratification remains pending. Historical implementation evidence is linked from the [delivery record](SPEC-0011-delivery.md); this spec-only PR makes no current implementation or release acceptance claim.

## Acceptance criteria

- [ ] AC-1 Editors distinguish effective source/variant, save destination and unsaved draft without inventing DB/session persistence.
- [ ] AC-2 Book/global saves survive reload and process restart while bundled resources remain unchanged/read-only.
- [ ] AC-3 Model-specific-first resolution and per-candidate reset/fallback agree across every reader and execution path, using the effective task model, including a task override different from `default_model` and a reviewer prompt sharing that model.
- [ ] AC-4 The editor identifies the effective runtime task model, source/variant and save destination, including prompts without their own model picker, and explains shadowed generic book/global overrides.
- [ ] AC-5 Save/reset/restore require the loaded revision and reject conflicts without changing selection or losing the draft.
- [ ] AC-6 Two concurrent mutations/recovery attempts have one winner; no live/paused owner is stolen or successor lock deleted; A→B→A selections cannot evade revision checks.
- [ ] AC-7 Ordinary identical-state/content Save is a no-op; explicit creation materializes a missing variant even with inherited-identical bytes. Partial copy failures retain completed variants and reconcile retries without overwrite or duplicate versions.
- [ ] AC-8 Write/pointer failures never activate an orphan or report success. A stranded prompt lock does not prevent startup, valid committed reads, stage runs or regular/bounded CLI runs using coherent committed inputs; Settings → Prompts provides safe global recovery and unprovable ownership remains scoped.
- [ ] AC-9 Reset and selecting historical versions retain all previous bytes and recoverable selections.
- [ ] AC-10 Invalid names, model collisions, labels, pointer content, traversal and symlinks below an otherwise valid root cannot write outside the owning root.
- [ ] AC-11 A Save response cannot clear newer typing; conflicts/errors preserve dirty state and navigation guards. Create prompt files reports partial results honestly and retries only missing targets after rereading their revisions.
- [ ] AC-12 API, stage, targeted edit, agent, image and both regular/bounded CLI calls use the same effective prompt and inspectable content identity; existing fingerprint/consent readers agree.
- [ ] AC-13 Effective template/include changes affect request caches/freshness; Save starts no generation and does not mislabel in-flight work.
- [ ] AC-14 Migration is idempotent, retains source history, handles different-byte collisions and preserves newer target selections; imported books initialize correctly and ordinary reads perform no migration writes.
- [ ] AC-15 Desktop and Docker save with read-only bundled resources; restart, forced termination and supported volume persistence retain overrides. Windows quit/crash/relaunch is executed by Guillermo Bergengruen (@gbergengruen), with the build/head and results recorded under #1368 before platform acceptance.
- [ ] AC-16 Changing override roots leaves bundled render-template lookup intact.
- [ ] AC-17 Book archive/import retains book overrides and used-prompt provenance; host-global differences remain explicit.
- [ ] AC-18 All new editor/errors are translated in all supported locales from `apps/studio/src/i18n/locales.ts` (currently `en`, `pt-BR`, `es`, `fr`, `sq`, `uk`); no new dependencies are added.

## Test plan

Implementation PRs add `AC-n:` test-title tags and maintain an evidence ledger with the test path, exact tested head, CI result, platform scope and remaining limitations. Grouped criteria below do not imply current completion.

| Layer | Criteria | Required fixtures |
|---|---|---|
| Resolver | AC-3, AC-4, AC-9, AC-10, AC-16 | Book/global/bundled generic + current model variants, task override ≠ default_model, inherited Translation-only Easy Read model, shared reviewer/edit models, per-candidate Reset, legacy flat/version directories, corrupt/missing pointers, static partials/layouts and bundled sibling templates. |
| Filesystem/API | AC-2, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-14 | Read-only defaults, independent writers, ABA, stale-identical retry, explicit inherited-identical variant creation, partial-copy failure/retry, failed publication, dead/live/paused owners, competing reclaimers, interrupted recovery, source-retaining migration/collisions/newer selections/imported books. |
| Security regression M6 | AC-10 | `.versions/<name>` symlink below a valid book root: HTTP 400, no outside write; removing the child-link guard makes the test fail. |
| Studio | AC-1, AC-4, AC-5, AC-7, AC-8, AC-11, AC-18 | Continued/reverted typing, cross-book/model late replies, conflict/error drafts, ambiguous responses, real navigation, Reset/Restore, global recovery in Settings without a book, partial-copy counts/retry, usable recovery and all supported locales. |
| Caller parity / M11 | AC-3, AC-8, AC-12, AC-13 | Transport captures from actual entry points, including bounded-Sectioning CLI; removing that DAG engine's global root makes M11 fail. Include setup, image prompts, latest easy-read and consent/fingerprint readers. With a stranded global/book prompt lock, stage and regular/bounded CLI runs consume valid coherent committed inputs without migration/gate waits; corrupt or unstable required inputs fail only the affected operation before provider calls. |
| Freshness/cache | AC-12, AC-13 | No generation on Save; unchanged/unrelated input reuse; static dependency changes; captured multi-call inputs; preservation of manual/unknown content and assets; scoped unsupported dependency behavior. |
| Packaging/portability | AC-2, AC-8, AC-15, AC-16, AC-17 | Docker app/default/custom volumes and recreation; packaged desktop user data, quit/crash/relaunch including Windows; real book ZIP/SQLite provenance across differing host globals; no exported locks/temp files; coherent concurrent export. |

Historical green CI and the API-target Docker build do not certify these current integrated/platform behaviors. Run focused tests and the current repository checks on each completed slice, and obtain non-author re-review of the fixed findings. Release verification remains separate.

## Rollout and completion

The [delivery record](SPEC-0011-delivery.md) owns the exact source preservation, issue/PR mapping and review checklist. Review budget: about 1,000 changed lines per PR; measure the actual diff and split coherent behavior or obtain a reasoned exception rather than separating essential tests.

1. **A — this PR:** review SPEC-0011/ADR 027; record actual approval in the spec and INDEX only after it is given.
2. **B — primitives/recovery ([#1366](https://github.com/unicef/adt-studio/issues/1366)):** schemas, immutable publication and safe ownership/recovery, tested but not yet enabled in production.
3. **C — reader/root parity ([#1367](https://github.com/unicef/adt-studio/issues/1367)):** all consumers and existing fingerprint/consent readers understand the new format; preserve legacy reads and bundled template lookup. Do not activate new-format writes before every matching reader is ready.
4. **D — migration/mutations ([#1368](https://github.com/unicef/adt-studio/issues/1368)):** activate writable roots and controlled migration; enforce loaded revisions with all client revision plumbing, essential draft/error behavior and translated recovery UX in the same slice. Never release strict 428 enforcement without compatible clients.
5. **E — editor completion:** source/variant/destination/dirty feedback, history and navigation acceptance, all supported locales. D + E close #629 only after its four user-facing acceptance criteria pass.
6. **F — freshness/portability completion ([#1369](https://github.com/unicef/adt-studio/issues/1369)):** finish AC-13 and AC-17 using current shared APIs. A temporary warning-only remainder needs a named issue/owner and cannot silently certify output freshness. Keep SPEC-0011 in progress until all ACs are evidenced.

Each implementation PR updates the spec/INDEX and its AC evidence. #887 merging means the specification landed, not that the feature shipped. Close #644 as superseded after attribution and preserved source are recorded; leave #629 open until D/E acceptance. No application merges are authorized by specification approval alone.

Rollback retains migrated roots, immutable versions/selections and legacy sources. A binary unable to read new selections needs an explicit compatibility path; preserve readable committed content and disable unsafe edits rather than deleting data or restoring destructive Reset. Root configuration remains an operational setting, not another user-selectable persistence mode.

## Decision record and final re-review

In [review 6313530054](https://github.com/unicef/adt-studio/pull/887#pullrequestreview-6313530054), **@rechkunov agreed with D1–D4 subject to the listed additions**. This revision records that decision accurately in the front matter and adds the behavior below. The review was `COMMENTED`, not `APPROVED`; `status: in-review`, `approvers: []` and ADR 027's proposed status remain until final human re-review. The earlier 16 December date was a proposed review target, not a missed approval or automatic acceptance.

| Decision | Agreed direction and added contract | Final state |
|---|---|---|
| D1: scopes, precedence and model feedback | Two persisted scopes and model-first resolution; selected model is the effective task model with configured task inheritance before default fallback, including shared reviewer prompts; task/default divergence fixtures in AC-3/4. | Agreed subject to additions; re-review requested |
| D2: mutation/client compatibility | Required target revisions for every write, including Create prompt files; explicit variant creation is not an inherited-identical no-op; independently atomic copy loop retains and reports partial results. | Agreed subject to additions; re-review requested |
| D3: shared-root recovery and migration | Proof-based dead-owner recovery; global recovery in Settings → Prompts; stage/CLI runs proceed from coherent valid committed inputs despite a stranded prompt lock, without weakening book admission/publication. | Agreed subject to additions; re-review requested |
| D4: bounded delivery and platform acceptance | B/C remain minimal preparation for D, where the live Save failure is fixed; Windows executor is Guillermo Bergengruen (@gbergengruen); @rechkunov coordinates review and the staging-build handoff; no unverified platform is called accepted. | Agreed subject to additions; re-review requested |

Owner @ksokolovic supplies revisions; @rechkunov coordinates final review and any additional product/platform reviewer. Delivery ownership does not constitute non-author approval.
